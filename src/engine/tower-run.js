import { DWARVEN_VEIN_DIG, DWARVEN_VEIN_DIG_V2, isDigCellAction } from './dwarven-vein-dig.js';
import { cupPrize } from './kiln-cup-duel.js';
import { G1c, G2c, cupPairForGameId, isCupGameId, resolveCupVersion } from './cup-version.js';
import { validCupCommand } from './pantheon-cup-duel.js';
import { FORGE_OVERHEAT } from './forge-overheat.js';
import { allowsMinigameAction, isMinigameVerb, minigameRng, openMinigame, playMinigame } from './minigames.js';
import { composePacks, CUSTOM_DEAL_RULES, dealFloorFromPacks, resolveFloorCard, storyRngForFloor } from './floor-pack-deal.js';
import { allOwnedRelicIds, buyInfirmaryAid, commitLoanConsumption, createHamletBase, reconcileReturnedLoans,
  upgradeTrack, vaultSpoils } from './hamlet-base.js';
import { quoteReturn as quoteHamletReturn, returnReason } from './hamlet-return.js';
import { resolveCardDefinition } from './effects.js';
import { addCard, attackPlan, eventPlan, legalEraSelection } from './pack-event-plan.js';
import { canAcquire, canEmbark, canOffer, storyCardDefinition } from './job-policy.js';
import { createRng, restoreRng } from './rng.js';
import { check, COMBAT_PHASES, deepFreeze, shape } from './types.js';
import { carriedTowerHP, endTowerTurn, playTowerCard, previewTowerPlay as forecastPlay, previewTowerEndTurn, startTowerCombat } from './tower-combat.js';
import { eraDraft, eraNodeRng, eraVictoryOffer, generateEraShop } from './world-era-map.js';
import { makeEraAssist } from './world-era-combat.js';
import { MAX_WORLD_REVISION, quoteEndpoint, validCampaignId, validWorldSeed, worldAid } from './world-expedition.js';
import { BOX, countEraCurses, FREQUENCY_JAM, ORDINARY_ERA_RELICS, RING } from '../worlds/era-items.js';
import { CIPHER_STRIP, DELIVERY_GOODS, DISTRICT_ADDRESSES, DRAFT_WEIGHTS, ERA_PRICES, ERA_ROW_FIXTURES, ERA_RULES, FIRST_KILN_PAY,
  ERA_ROWS, eraPeacefulSite, isContestedEra, LOCAL_FACTIONS, MAX_ERA_INPUTS, TIERS, VICTORY_GOLD } from '../worlds/era-rules.js';
import { EXPEDITION_LORE, EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { floorCardPack, storyPackId } from '../worlds/floor-card-packs.js';
import { commissionLogistics, commissionNodeId, commissionRng } from '../worlds/hamlet-commission-cards.js';
import { ACTIVE_KEEPSAKES, appraisalAllows, CARD_SALVAGE_PRICES, HAMLET_TRACKS, instructionAllows,
  hamletCardDefinition, isTrainingCard, MAX_EMBARK_PRINCIPAL, RELIC_SALVAGE_PRICES, restHeal, smithHeal } from '../worlds/hamlet-rules.js';
import { ACT2_BOUND_SKILLS, ACT2_FACTIONS, ACT2_FLOORS, ACT2_LOCAL_CARDS, act2Modifiers } from '../worlds/tower-act2.js';
import { ACT3_BOUND_SKILLS, ACT3_FACTIONS, ACT3_FLOORS, ACT3_LOCAL_CARDS, act3Modifiers } from '../worlds/tower-act3.js';
import { classifyTowerCard, classifyTowerRelic, isMasterworkCard, isTowerCardUpgradable, kilnRouteForStar, thinAnvilOffer,
  towerAuthoredPack, towerCardDefinition, TOWER_CATALOG_VERSION, towerDepthImplemented, towerEncounter, towerEpilogue, towerFloorPack,
  towerFloorSkill, towerLocalCards, TOWER_MODE, towerRelicAdditions, towerRelicDefinition, towerRoute, TOWER_ROUTES,
  TOWER_RULES, TOWER_SCHEMA } from '../worlds/tower-catalog.js';
import { masterworkLoanFace, masterworkRank } from '../worlds/tower-keywords.js';
import { getHeroClass } from '../worlds/heroes.js';
import { getTravelerJob } from '../worlds/traveler-jobs.js';

export { returnReason };
const path = 'tower run';
const need = (ok, reason) => check(ok, path, reason);
const deny = reasonKey => ({ allowed: false, reasonKey });
const allow = (params = {}, requiresConfirm = false) => ({ allowed: true, params, requiresConfirm });
// Only runtime projections carry this binding. Traveler and transactions
// spread enumerable symbols, while wire data cannot supply one.
const arcPorts = Symbol('arcPorts');
export const withArcPorts = (state, ports) => ({ ...state, [arcPorts]: ports });
export function withoutArcPorts(state) {
  const { [arcPorts]: _, ...plain } = state;
  return plain;
}

const schemaOk = state => state.schema === TOWER_SCHEMA && state.rules === TOWER_RULES && state.mode === TOWER_MODE;
// Only the worlds/8 adapter supplies this field. Pinned writers keep their old pools and receipts.
const jobOf = state => state.activeLeg?.jobId ?? state.equippedJobId;
const acquire = (state, kind, worldId, id) => !jobOf(state) || canAcquire(jobOf(state), { kind, worldId }, { id });
const isEcho = leg => leg.routeKind === 'commission';
const freshRoute = packId => ({ packId, rows: [], routeFreight: null, aids: [], clear: null });
const routeOf = ({ activeLeg: leg, chronicleLedger, openCommission }) => !leg?.packId ? null :
  isEcho(leg) ? openCommission : chronicleLedger.routes[leg.routeKey];
const rowOf = state => routeOf(state)?.rows.at(-1);
const packOf = state => towerFloorPack(state.activeLeg?.packId);
const authoredWorlds = deepFreeze({
  act2: { boundSkills: ACT2_BOUND_SKILLS, factions: Object.keys(ACT2_FACTIONS) },
  act3: { boundSkills: ACT3_BOUND_SKILLS, factions: Object.keys(ACT3_FACTIONS) },
});
const authored = world => Object.hasOwn(authoredWorlds, world);
const authoredFloors = [...ACT2_FLOORS, ...ACT3_FLOORS];
const factionsFor = world => authoredWorlds[world]?.factions ?? LOCAL_FACTIONS[world];
const freightFor = pack => pack.freight ?? DELIVERY_GOODS[pack.world];
const authoredRng = (seed, packId, ...domain) => createRng(JSON.stringify([TOWER_RULES, seed, packId, ...domain]));
const enabledLeg = ({ activeLeg: leg }, maxAct) => !authored(leg?.world) || towerDepthImplemented(leg.depthId, maxAct);
const wallet = leg => leg.principalLeft + leg.earnedLeft;
const owned = state => [...new Set([...allOwnedRelicIds(state.base, state.activeLeg),
  ...(state.activeLeg?.newCargo ?? []).filter(spoil => spoil.kind === 'relic').map(spoil => spoil.relicId)])];
const masterworkOwned = (state, id) => isMasterworkCard(id) && (state.base.vaultCards.some(card => card.cardId === id) ||
  (state.activeLeg?.newCargo ?? []).some(spoil => spoil.card?.cardId === id));
const isClear = reason => reason === 'duel-win' || reason === 'deliver';
const freshDepths = ['tower:21'];
const sideDepth = 'side:marsh';
const firstClearNotice = deepFreeze({ duel: { en: 'Next stop: Year 10 Kiln Belly', 'zh-CN': '下一站：第10年 · 炉腹' },
  deliver: { en: 'Next stop: Rebel Supply Line', 'zh-CN': '下一站：叛军补给线' } });
const canPass = kind => ['shop', 'rest', 'event'].includes(kind);

export function createTower({ seed = 0, heroId = 'warrior', campaignId = 'campaign' } = {}) {
  need(validCampaignId(campaignId) && validWorldSeed(seed), 'invalid identity or seed');
  return deepFreeze({ schema: TOWER_SCHEMA, rules: TOWER_RULES, mode: TOWER_MODE, origin: { kind: 'fresh' },
    campaignId, seed: seed === 0 ? 0 : seed, heroId, revision: 0, stars: { kiln: 3, marsh: 3 }, base: createHamletBase({ heroId }),
    chronicleLedger: { routes: {}, cleared: { kiln: false, marsh: false }, unlockedPacks: ['f21-3'], services: {} },
    districtUses: {}, firstPay: false, nextCommissionNo: 1, openCommission: null, activeLeg: null, lastReturn: null,
    ledgerHead: { pageCount: 0, headPageIndex: null, headDigest: null, pendingEntries: [] },
    catalogVersion: TOWER_CATALOG_VERSION, kilnMode: 'tower', kilnBranch: null, unlockedDepths: [...freshDepths],
    milestones: [], act1Complete: false, epilogueRouteId: null });
}

// Called only by the codec after the old writer has validated a safe boundary.
export function projectTowerBoundary(boundary) {
  const signed = boundary.chronicleLedger.cleared.kiln || boundary.stars.kiln !== 3;
  const act1Complete = [0, 6].includes(boundary.stars.kiln);
  return deepFreeze({ ...boundary, schema: TOWER_SCHEMA, rules: TOWER_RULES, mode: TOWER_MODE,
    origin: { kind: 'carry6', boundary }, catalogVersion: TOWER_CATALOG_VERSION,
    kilnMode: signed ? 'legacy-era' : 'tower', kilnBranch: null,
    unlockedDepths: [...freshDepths, ...(boundary.chronicleLedger.cleared.kiln ? [sideDepth] : []),
      ...(act1Complete ? ['tower:24'] : [])], milestones: [], act1Complete,
    epilogueRouteId: act1Complete ? kilnRouteForStar(boundary.stars.kiln).routeId : null });
}
export const towerDestinations = (state, { maxAct = 3 } = {}) => [...state.unlockedDepths.filter(id => towerDepthImplemented(id, maxAct) &&
  !(id === 'tower:21' && state.kilnMode === 'legacy-era' && state.act1Complete)),
  ...(state.epilogueRouteId ? [state.epilogueRouteId] : [])];
export const towerEmbarkRoute = (state, id) => state.kilnMode === 'legacy-era' && id === 'tower:21' ?
  kilnRouteForStar(state.stars.kiln) : towerRoute(id, state.kilnBranch, state.stars.marsh);
export function towerCommissionPacks(state, { maxAct = 3 } = {}) {
  if (state.openCommission) {
    const { packId } = state.openCommission;
    const pack = towerAuthoredPack(packId);
    return !pack || towerDepthImplemented(pack.depthId, maxAct) ? [packId] : [];
  }
  return [...state.chronicleLedger.unlockedPacks, ...authoredFloors.filter(pack =>
    towerDepthImplemented(pack.depthId, maxAct) && state.unlockedDepths.includes(pack.depthId)).map(pack => pack.id)];
}
export const towerDistrictSlots = state => state.stars.kiln === 0 ?
  DISTRICT_ADDRESSES.map(address => ({ address, used: Object.hasOwn(state.districtUses, address) })) : [];
export const hasTowerKilnSenateSeat = state => state.stars.kiln === 0 && state.base.keepsakes.includes(CIPHER_STRIP);

// Memoization is keyed by immutable route identity, not by combat inputs or custody.
// A plain-data reload derives exactly the same private deal.
const dealtRoutes = new WeakMap();
function dealAuthoredFloor(seed, pack, commissionNo) {
  const echo = commissionNo !== undefined;
  const rng = (...domain) => echo ? commissionRng(seed, commissionNo, pack.id, ...domain) : authoredRng(seed, pack.id, ...domain);
  const id = (r, col) => echo ? commissionNodeId(commissionNo, pack.id, r, col) : `${pack.id}:${r}:${col}`;
  const doors = echo ? commissionLogistics(seed, commissionNo, pack.id) : rng('doors').shuffle(pack.events);
  const reprise = fight => ({ ...fight, enemies: fight.enemies.map(enemy => ({ ...enemy, intents: [pack.fights.repeatIntent, ...enemy.intents] })) });
  const normals = [0, 1].flatMap(bag => rng('normal-bag', bag).shuffle(pack.fights.normal).map(fight => bag ? reprise(fight) : fight));
  const lateElite = reprise(pack.fights.elite);
  let door = 0, normal = 0;
  return deepFreeze({ addresses: [], rows: ERA_ROWS.map((types, i) => types.map((type, col) => ({
    id: id(i + 1, col), r: i + 1, col, type, world: pack.world,
    card: type === 'normal' ? normals[normal++] : type === 'elite' ? (i === 1 ? pack.fights.elite : lateElite) :
      type === 'endpoint' ? pack.fights.boss : null,
    event: type === 'event' ? doors[door++] : null,
    next: ERA_ROWS[i + 1]?.map((_, c) => id(i + 2, c)) ?? [],
  }))) });
}
function floorFor(seed, route) {
  const cached = dealtRoutes.get(route);
  if (cached && cached.seed === seed) return cached.floor;
  const { packId, commissionNo } = route;
  const pack = towerAuthoredPack(packId);
  if (pack) {
    const floor = dealAuthoredFloor(seed, pack, commissionNo);
    dealtRoutes.set(route, { seed, floor });
    return floor;
  }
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
function floorOf(state) {
  const floor = floorFor(state.seed, routeOf(state));
  const transform = state[arcPorts]?.floor;
  return transform ? transform(state, structuredClone(floor)) : floor;
}
const visibleNode = ({ event, card, ...node }, chronicle) => ({ ...node,
  ...(event && chronicle && node.world === 'kiln' && node.star === 1 && event.id === 'two-wanderers' && { hint: 'travel-pack' }),
  ...(event && chronicle && node.world === 'kiln' && node.star === 1 && event.id === 'monument-of-patches' && { hint: 'copper-ring' }) });
export function towerMap(state) {
  return !routeOf(state) ? [] : floorOf(state).rows.map(row => row.map(node => visibleNode(node, !isEcho(state.activeLeg))));
}
function reachable(state) {
  const { scene, peaceful, transit } = state.activeLeg ?? {};
  if (peaceful || transit || !['map', 'junction'].includes(scene?.kind)) return [];
  const row = rowOf(state);
  return (floorOf(state).rows[row ? row.r - Number(!row.done) : 0] ?? []).filter(node => !row || row.done || node.col === row.col);
}
export const towerReachable = state => reachable(state).map(node => visibleNode(node, !isEcho(state.activeLeg)));
function currentNode(state) {
  const leg = state.activeLeg;
  if (!leg?.packId) return null;
  const { scene } = leg;
  if (scene.kind === 'district') return floorOf(state).addresses.find(node => node.event?.id === scene.address) ?? null;
  if (scene.r != null) return floorOf(state).rows[scene.r - 1][scene.col];
  if (leg.transit && ['junction', 'revisit'].includes(scene.kind)) return floorOf(state).rows[10][0];
  return null;
}
export const currentTowerNode = state => {
  const node = currentNode(state);
  return node ? visibleNode(node, !isEcho(state.activeLeg)) : null;
};
export const currentTowerEvent = state => ['event', 'district'].includes(state.activeLeg?.scene.kind) ? currentNode(state)?.event ?? null : null;
const isCupLeg = leg => leg.world === 'kiln' && leg.routeKind === 'chronicle' && !leg.peaceful && !leg.transit &&
  leg.depthId === 'tower:21' && leg.routeId === 'kiln:year0';

function cupConflict() {
  throw new TypeError('cupVersionConflict');
}

function dataField(record, key) {
  const field = Object.getOwnPropertyDescriptor(record, key);
  return field?.enumerable && Object.hasOwn(field, 'value') ? field.value : undefined;
}

function cupPort(ports) {
  if (!ports || !Object.hasOwn(ports, 'cup')) return null;
  const cup = dataField(ports, 'cup');
  if (!cup || typeof cup !== 'object' || ![null, Object.prototype].includes(Object.getPrototypeOf(cup)) ||
      Reflect.ownKeys(cup).length !== 3) cupConflict();
  const gameId = dataField(cup, 'gameId'), printingId = dataField(cup, 'printingId'), xpStart = dataField(cup, 'xpStart');
  if (!isCupGameId(gameId) || !printingId || !Number.isInteger(xpStart) || xpStart < 0 || xpStart > 100) cupConflict();
  return { gameId, printingId, xpStart };
}

// Traveler projects both Arc generations onto the same Tower schema. Bind
// rules independently of cup so arc/2 can never default a missing selection.
function towerCupVersion(state) {
  const ports = state[arcPorts];
  const leg = state.activeLeg;
  const { scene } = leg;
  if (!state.equippedJobId || !isCupLeg(leg) || scene.r !== 6) cupConflict();
  const cup = cupPort(ports);
  const rules = !ports ? 'traveler-jobs/1' : Object.hasOwn(ports, 'rules') ?
    dataField(ports, 'rules') : cup ? 'arc/2' : 'arc/1';
  const schema = rules === 'arc/2' ? 'worlds/10' : ports ? 'worlds/9' : 'worlds/8';
  const opening = scene.kind === 'minigame' ? cupPairForGameId(rowOf(state)?.gameId) : null;
  const pair = resolveCupVersion({ host: 'story', rules: { schema, rules, cupGameId: cup?.gameId ?? null },
    opening, sourceId: leg.routeId });
  if (cup && pair.printingId !== cup.printingId) cupConflict();
  if (opening && (scene.gameId !== pair.gameId || pair.gameId === G2c && scene.view.xpStart !== cup.xpStart)) cupConflict();
  return pair.gameId;
}

export function towerMinigameEntry(state) {
  const leg = state.activeLeg;
  if (!state.equippedJobId || !leg || leg.world !== 'kiln' || leg.routeKind !== 'chronicle' ||
      leg.peaceful || leg.transit) return null;
  const cup = isCupLeg(leg);
  const forge = leg.depthId === 'tower:23' && ['kiln:year20', 'kiln:rebel2'].includes(leg.routeId);
  const dig = leg.depthId === 'tower:22' && ['kiln:year10', 'kiln:rebel1'].includes(leg.routeId);
  if (!cup && !forge && !dig) return null;
  const doorId = cup ? G1c : dig ? DWARVEN_VEIN_DIG : FORGE_OVERHEAT;
  const { scene } = leg;
  const row = rowOf(state);
  if (scene.kind !== 'event' || scene.r !== 6 || !row || row.done || row.attack || row.gameId) return null;
  const col = minigameRng(doorId, { seed: state.seed, source: leg.routeId, r: 6, col: 0 }, 'door').nextInt(0, 1);
  const gameId = cup ? towerCupVersion(state) : dig ? DWARVEN_VEIN_DIG_V2 : doorId;
  return scene.col === col ? gameId : null;
}

export const towerDraft = state => state.activeLeg?.scene.draft ?? [];
export function towerStock(state) {
  const leg = state.activeLeg;
  if (leg?.scene.kind !== 'shop') return [];
  const { stock, sold } = rowOf(state);
  const unavailable = new Set(owned(state));
  return stock.map(offer => {
    const jobLocked = offer.kind === 'card' && offer.id !== null && !acquire(state, 'shop', leg.world, offer.id);
    return { ...offer, sold: sold.includes(offer.slot),
      unavailable: jobLocked || offer.id === null || (offer.kind === 'card' && masterworkOwned(state, offer.id)) ||
        (offer.kind === 'relic' && unavailable.has(offer.id)) ||
        (offer.kind === 'good' && leg.routeFreight === offer.id),
      ...(jobLocked && { unavailableReason: { en: 'Not available to this job', 'zh-CN': '此货位不适用当前职业' } }) };
  });
}

function nodeRng(state, node, ...domain) {
  return isEcho(state.activeLeg) ? commissionRng(state.seed, state.openCommission.commissionNo, state.activeLeg.packId,
    domain[0], node.r, node.col, ...domain.slice(1)) : authored(node.world) ?
    authoredRng(state.seed, state.activeLeg.packId, node.r, node.col, ...domain) : eraNodeRng(state, node, ...domain);
}
const themedDepth = ({ activeLeg, kilnMode }) => authored(activeLeg.world) || kilnMode === 'tower' && activeLeg.world === 'kiln' ?
  activeLeg.depthId : null;
const cardPools = (state, worldId, kind) => {
  const job = getTravelerJob(jobOf(state));
  const pools = [job?.jobCards ?? getHeroClass(state.heroId).classCards,
    towerLocalCards(worldId, themedDepth(state)).filter(card => !masterworkOwned(state, card.id))];
  return job ? pools.map(pool => pool.filter(def => canOffer(job, { kind, worldId }, def))) : pools;
};
function weightedCard(pool, excluded, weights, rng) {
  const buckets = TIERS.map(tier => pool.filter(card => card.rarity === tier && !excluded.includes(card.id)));
  return rng.pick(rng.pickWeighted(buckets.map((item, i) => ({ item, weight: item.length ? weights[i] : 0 }))));
}
function relicOffers(state, node, faction, tier, excluded, ...domain) {
  const additions = domain[0] === 'event-effect' && !authored(node.world) ? [] : towerRelicAdditions(node.world, themedDepth(state));
  return nodeRng(state, node, ...domain).shuffle([...ORDINARY_ERA_RELICS, ...additions].filter(relic =>
    relic.world === node.world && relic.faction === faction && relic.rarity === tier)).filter(relic => !excluded.includes(relic.id));
}
function pickRelic(state, node, faction, tier, excluded, domain, sameTier = false) {
  for (const rarity of [tier, ...(sameTier ? [] : [...TIERS].reverse().filter(other => other !== tier))]) {
    for (const maker of [faction, ...factionsFor(node.world).filter(other => other !== faction)]) {
      const [relic] = relicOffers(state, node, maker, rarity, excluded, ...domain);
      if (relic) return relic;
    }
  }
  return null;
}
function makeDraft(state, node) {
  const ids = generateDraft(state, node);
  return state[arcPorts]?.draft?.(state, node, ids) ?? ids;
}
function generateDraft(state, node) {
  if (!jobOf(state) && !isEcho(state.activeLeg) && !themedDepth(state)) return eraDraft(state, node);
  const pools = cardPools(state, node.world, 'draft');
  const ids = [];
  const third = nodeRng(state, node, 'draft-source', 2).nextInt(0, 1);
  for (const [slot, pool] of [0, 1, third].entries()) {
    let candidates = pools[pool];
    // At most one Heavy in Act II, and always a no-self-cost defensive pick in Act III.
    if (node.world === 'act2' && ids.some(id => towerCardDefinition(id, state.heroId).heavy)) {
      candidates = candidates.filter(card => !card.heavy);
    } else if (node.world === 'act3' && slot === 1) {
      candidates = candidates.filter(card => !card.selfHpCost && card.effects.some(effect => effect.type === 'block'));
    }
    ids.push(weightedCard(candidates, ids, DRAFT_WEIGHTS[node.type], nodeRng(state, node, 'draft', slot)).id);
  }
  return ids;
}
function makeShop(state, node) {
  const offers = generateShop(state, node);
  return state[arcPorts]?.stock?.(state, node, offers) ?? offers;
}
function generateShop(state, node) {
  const excluded = [...owned(state)];
  if (!jobOf(state) && !isEcho(state.activeLeg) && !themedDepth(state)) return generateEraShop({ ...state, items: excluded }, node);
  const rng = (...domain) => nodeRng(state, node, ...domain);
  const { id, price } = freightFor(packOf(state));
  return [
    { slot: 'good', kind: 'good', id, price },
    ...cardPools(state, node.world, 'shop').map((pool, i) => {
      const slot = i === 0 ? 'class-card' : 'local-card';
      const card = weightedCard(pool, [], DRAFT_WEIGHTS.normal, rng('shop-card', slot));
      return { slot, kind: 'card', id: card.id, tier: card.rarity, price: ERA_PRICES.card[TIERS.indexOf(card.rarity)] };
    }),
    ...factionsFor(node.world).map((faction, i) => {
      const slot = i === 0 ? 'relic-a' : 'relic-b';
      const roll = rng('shop-tier', slot).nextInt(1, 4);
      const rank = i === 0 ? Number(roll > 2) : 1 + Number(roll > 3);
      const tier = TIERS[rank];
      const relic = pickRelic(state, node, faction, tier, excluded, ['shop-relic', slot], true);
      if (relic) excluded.push(relic.id);
      return { slot, kind: 'relic', id: relic?.id ?? null, tier, price: relic ? ERA_PRICES.relic[rank] : null };
    }),
  ];
}

function economy(state) {
  const { activeLeg: leg, base } = state;
  return { heroId: state.heroId, seed: state.seed, hp: leg.hp, maxHP: base.maxHP, gold: wallet(leg),
    ...(leg.jobId && { jobId: leg.jobId }), deck: leg.deck, items: [...new Set([...leg.combatItems, ...base.keepsakes])], nextCardId: base.nextId };
}
function quotesFor(state, deck) {
  const leg = state.activeLeg;
  if (!leg || leg.peaceful) return null;
  const pack = packOf(state);
  const { world, star } = pack;
  const def = authored(world) ? pack : EXPEDITION_WORLDS[world];
  const aid = worldAid(deck, world, authored(world) ? authoredWorlds : undefined);
  const duel = { ...quoteEndpoint(def, 'order', aid), championId: def.endpoint.targets[0].id };
  if (world === 'kiln') duel.hp += 28 * Math.abs(3 - star);
  const deliver = quoteEndpoint(def, 'chaos', aid);
  const freight = leg.routeFreight === deliver.itemId ? 0 : freightFor(pack).price;
  const quotes = { aid, duel, deliver: { ...deliver, freight, total: deliver.gold + freight }, transit: leg.transit };
  return state[arcPorts]?.quotes?.(state, quotes) ?? quotes;
}
export const towerQuotes = state => quotesFor(state, state.activeLeg?.deck);

function eventContext(state, node) {
  const { world, star, id, event, type, card } = node;
  return { sourceWorld: world, sourceStar: star, eventId: event?.id, peaceful: state.activeLeg.peaceful,
    rng: (choice, index, ...purpose) => nodeRng(state, node, 'event-effect', choice, index, ...purpose),
    relicOffers: (next, faction, tier, choice, index) => relicOffers(state, node, faction, tier,
      [...owned(state), ...next.items], 'event-effect', choice, index),
    boundId: `bound-${id.replaceAll(':', '-')}`, quotes: next => quotesFor(state, next.deck),
    ...(jobOf(state) && { policy: {
      classCards: getTravelerJob(jobOf(state)).jobCards,
      localCards: towerLocalCards(world, themedDepth(state)),
      canOfferCard: id => canOffer(jobOf(state), { kind: 'event', worldId: world }, { id }),
      canAcquireCard: (kind, id) => acquire(state, kind, world, id),
    } }),
    maxHPCap: (getTravelerJob(jobOf(state)) ?? getHeroClass(state.heroId)).maxHp + 24,
    lockedTarget: state.activeLeg.transit ? null : rowOf(state)?.attack,
    endpoint: type !== 'endpoint' ? null : authored(world) ? aid => ({ ...card, enemies: [
      { ...card.enemies[0], maxHp: quoteEndpoint(packOf(state), 'order', aid).hp }, ...card.enemies.slice(1),
    ] }) : aid => resolveFloorCard(card, { aid }) };
}

export function towerPriorHostility(state, world, star, group) {
  if (!group || authored(world) || isEcho(state.activeLeg ?? {})) return [];
  // Route insertion order is Chronicle admission order, including paused routes.
  const result = [];
  for (const route of Object.values(state.chronicleLedger.routes)) {
    const pack = towerFloorPack(route.packId);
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

const canUpgrade = (state, id) => isTowerCardUpgradable(state.activeLeg.deck.find(card => card.id === id), state.heroId);
const serviceAt = state => {
  const pack = packOf(state);
  return pack && eraPeacefulSite(pack.world, pack.star);
};
function targetsFor(state, node, event) {
  if (event) return [...event.cast.map(target => ({ ...target, entityKind: 'character' })),
    ...event.fixtures.map(target => ({ ...target, entityKind: 'object' }))];
  if (node?.type === 'endpoint') return (authored(node.world) ? packOf(state) : EXPEDITION_WORLDS[node.world]).endpoint.targets;
  const fixture = ERA_ROW_FIXTURES[node?.type];
  return serviceAt(state)?.targets ?? (fixture ? [fixture] : []);
}

const ordinaryRelic = id => classifyTowerRelic(id).kind === 'ordinary' ? towerRelicDefinition(id) : undefined;
const ordinaryCard = (card, heroId) => ['starter', 'ordinary'].includes(classifyTowerCard(card, heroId));
const upgradedFace = card => isMasterworkCard(card.cardId) ? masterworkRank(card) > 0 : card.upgraded;
const eventSalvageGold = { common: 100, uncommon: 180, rare: 300 };

// Keep the authored ordering and RNG domains. Delegate effects that don't
// depend on the Tower catalog, including linked keepsakes and story card pools.
function towerEventPlan(state, context, choice, target, selection, victory = false) {
  const effects = [...(choice.cost ?? []), ...(choice.effects ?? [])];
  const world = authoredWorlds[context.sourceWorld];
  if (!world && !effects.some(({ type }) => ['upgrade', 'remove', 'give', 'salvage', 'exchange', 'charity'].includes(type))) {
    return eventPlan(state, context, choice, target, selection);
  }
  const { give, remove, upgrade, pick } = selection ?? {};
  if (remove?.some(id => upgrade?.includes(id))) return deny('sameRemoveAndUpgrade');
  const { heroId } = state;
  const used = new Set(), forecast = [];
  let next = { ...state };
  for (const [i, effect] of effects.entries()) {
    const { type } = effect;
    // Authored aid/card catalogs are not part of the legacy event engine.
    switch (world && ['aid', 'card'].includes(type) ? `authored-${type}` : type) {
      case 'authored-aid': {
        const side = effect.side ?? target?.aidSide;
        const skill = world.boundSkills.find(skill => skill.aid === side);
        const id = context.boundId;
        const granted = skill && (context.policy?.canAcquireCard('aid', skill.card.id) ?? true) &&
          next.deck.filter(card => towerFloorSkill(card.cardId)).length < 2 && !next.deck.some(card => card.id === id);
        if (!granted && !victory) return deny('unavailableAid');
        const before = context.quotes(next);
        if (granted) next.deck = [...next.deck, { id, cardId: skill.card.id, upgraded: false }];
        forecast.push({ type, side, cardId: granted ? skill.card.id : null, before, after: context.quotes(next) });
        break;
      }
      case 'authored-card': {
        if (!ordinaryCard({ cardId: effect.cardId }, heroId) || !(context.policy?.canAcquireCard('event', effect.cardId) ?? true))
          return deny('unknownEventCard');
        next.deck = [...next.deck];
        addCard(next, effect.cardId);
        forecast.push({ type, cardId: effect.cardId });
        break;
      }
      case 'upgrade': {
        const eligible = next.deck.filter(card => isTowerCardUpgradable(card, heroId));
        const count = effect.count ?? 1;
        if (!effect.random) used.add('upgrade');
        const ids = effect.random ? context.rng(choice.id, i, 'upgrade').shuffle(eligible.map(card => card.id)).slice(0, count) : upgrade;
        if (ids?.length !== count || !ids.every(id => eligible.some(card => card.id === id))) return deny('invalidUpgrade');
        const cards = ids.map(id => {
          const card = eligible.find(card => card.id === id);
          const after = smithFace(card);
          return { card, after };
        });
        forecast.push({ type, cards: cards.map(({ card, after }) => {
          const def = towerCardDefinition(card.cardId, heroId);
          return { instanceId: card.id, before: resolveCardDefinition(def), after: resolveCardDefinition(def, after.upgraded),
            ...(def.masterwork && { forgeRankBefore: masterworkRank(card), forgeRankAfter: after.forgeRank }) };
        }) });
        next.deck = next.deck.map(card => cards.find(change => change.card.id === card.id)?.after ?? card);
        break;
      }
      case 'remove': {
        used.add('remove');
        const eligible = next.deck.filter(card => {
          const kind = classifyTowerCard(card, heroId);
          if (!/^card-[1-9]\d*$/.test(card.id)) return false;
          if (kind === 'curse') return effect.filter !== 'upgraded';
          return (kind === 'starter' || kind === 'ordinary' && effect.filter !== 'starter-or-curse') &&
            (effect.filter !== 'upgraded' || upgradedFace(card));
        });
        if (!remove || remove.length < (effect.min ?? 1) || remove.length > (effect.max ?? 1) ||
          !remove.every(id => eligible.some(card => card.id === id))) return deny('invalidRemoval');
        forecast.push({ type, cards: eligible.filter(card => remove.includes(card.id)) });
        next.deck = next.deck.filter(card => !remove.includes(card.id));
        break;
      }
      case 'give': case 'salvage': case 'exchange': {
        used.add('give');
        const relic = ordinaryRelic(give);
        if (!relic || relic.world !== context.sourceWorld || !next.items.includes(give) ||
          effect.faction && relic.faction !== effect.faction || effect.tiers && !effect.tiers.includes(relic.rarity)) return deny('invalidOrdinaryRelic');
        const tier = effect.outputTier === 'next' ? TIERS[TIERS.indexOf(relic.rarity) + 1] : effect.outputTier ?? relic.rarity;
        const count = effect.count ?? 1;
        const outputs = type === 'exchange' ? context.relicOffers(next, effect.outputFaction ?? relic.faction, tier, choice.id, i)
          .slice(0, count).map(item => item.id) : [];
        if (type === 'exchange' && outputs.length !== count) return deny('notEnoughDistinctRelics');
        const gold = type === 'salvage' ? (world ? RELIC_SALVAGE_PRICES : eventSalvageGold)[relic.rarity] : 0;
        next.items = [...next.items.filter(id => id !== give), ...outputs];
        next.gold += gold;
        forecast.push({ type, give, outputs, gold });
        break;
      }
      case 'charity':
        if (next.items.some(id => ordinaryRelic(id)?.faction === 'furnace-kin')) return deny('eligibleSalvageHeld');
        next.gold += 30;
        forecast.push({ type: 'gold', amount: 30 });
        break;
      default: {
        const selectsCard = type === 'card-offer' && effect.choose;
        if (selectsCard) used.add('pick');
        const op = type === 'lose-hp' && effect.perRemoval ? { ...effect,
          amount: effect.amount * (remove?.length ?? 0), perRemoval: false } : effect;
        const result = eventPlan(next, { ...context,
          rng: (id, _, ...domain) => context.rng(id, i, ...domain),
          relicOffers: (view, faction, tier, id) => context.relicOffers(view, faction, tier, id, i),
        }, { id: choice.id, effects: [op] }, target, selectsCard && pick !== undefined ? { pick } : null, victory);
        if (!result.allowed) return result;
        forecast.push(...result.forecast);
        next = { ...next, ...result.economy };
      }
    }
  }
  if (!Object.keys(selection ?? {}).every(key => used.has(key))) return deny('unusedSelection');
  if (used.has('remove')) {
    const cards = next.deck.filter(card => ordinaryCard(card, heroId));
    if (cards.length < 5 || !cards.some(card => viableCard(card, heroId).damage)) return deny('unsafeRemainingDeck');
  }
  const { hp, maxHP, gold, deck, nextCardId, items } = next;
  return { allowed: true, forecast, economy: { hp, maxHP, gold, deck, nextCardId, items }, outcomeKey: choice.outcomeKey ?? choice.id };
}

function towerAttackPlan(state, node, event, entity) {
  const view = economy(state), context = eventContext(state, node);
  if (!authored(node.world)) return attackPlan(view, context, event, entity);
  if (context.lockedTarget && entity !== context.lockedTarget) return deny('lockedAttackTarget');
  if (context.endpoint) {
    const { aid, duel: quote, transit } = context.quotes(view);
    return entity === quote.championId ? { allowed: true, encounter: context.endpoint(aid), targetId: entity,
      assistDef: null, quote, transit } : deny('wrongTarget');
  }
  const target = event?.cast.find(person => person.id === entity && person.combatProfile);
  if (!target) return deny('wrongTarget');
  const enemies = event.cast.filter(person => person.combatProfile && person.group === target.group).map(person => person.combatProfile);
  const ally = event.cast.find(person => person.aidSide && event.hostileEdges.some(([from, to]) => from === target.group && to === person.group));
  const outcomeKey = target.victoryOutcomeKey;
  const effects = [...(event.outcomes[outcomeKey]?.effects ?? []), ...(ally ? [{ type: 'aid' }] : [])];
  return { ...towerEventPlan(view, context, { id: outcomeKey, effects }, ally, null, true),
    targetId: entity, encounter: { id: event.id, enemies }, enemyCount: enemies.length,
    totalHP: enemies.reduce((sum, enemy) => sum + enemy.maxHp, 0), ally: ally ?? null, assistDef: makeEraAssist(event.id, ally) };
}

function minigameUpgrade(state, id) {
  const card = state.activeLeg.deck.find(card => card.id === id);
  if (!card || isTrainingCard(card) || !isTowerCardUpgradable(card, state.heroId)) return null;
  const def = towerCardDefinition(card.cardId, state.heroId);
  const after = smithFace(card);
  return { instanceId: card.id, before: resolveCardDefinition(def, card.upgraded), after: resolveCardDefinition(def, after.upgraded),
    ...(def.masterwork && { forgeRankBefore: masterworkRank(card), forgeRankAfter: after.forgeRank }) };
}

export function towerMinigameUpgrades(state) {
  return state.activeLeg.deck.map(card => minigameUpgrade(state, card.id)).filter(Boolean);
}

function towerCupContext(state, gameId) {
  const { jobId, routeId, scene: { r, col } } = state.activeLeg;
  const classCards = getTravelerJob(jobId).jobCards.filter(def => canOffer(jobId, { kind: 'event', worldId: 'kiln' }, def));
  return { seed: state.seed, source: routeId, r, col,
    ...(gameId === G2c && { host: 'story', xpStart: state[arcPorts].cup.xpStart }), classCards };
}

function previewCupPrize(gameId, context) {
  return cupPrize(context.classCards, minigameRng(gameId, context, 'reward/class'));
}

export function towerCupPrize(state) {
  const gameId = towerCupVersion(state);
  return previewCupPrize(gameId, towerCupContext(state, gameId));
}

function minigameAction(scene, verb, entity, selection) {
  if (scene.gameId === G2c) {
    const action = entity === null ? [verb] : [verb, entity];
    need(selection === undefined && validCupCommand(action), 'invalidMinigameAction');
    return action;
  }
  if (isDigCellAction(verb) || verb === 'mg-discard') {
    need(typeof entity === 'string' && /^[012]$/.test(entity), 'wrongTarget');
    const slot = Number(entity);
    if (isDigCellAction(verb)) {
      shape(selection, verb === 'mg-place' ? ['cell', 'rot'] : ['cell'], [], path);
      return verb === 'mg-place' ? [verb, slot, selection.cell, selection.rot] : [verb, slot, selection.cell];
    }
    need(selection === undefined, 'invalidSelection');
    return [verb, slot];
  }
  need(selection === undefined, 'invalidSelection');
  const hasTarget = ['mg-start', 'mg-claim', 'mg-drink', 'mg-trick'].includes(verb);
  need(hasTarget ? typeof entity === 'string' : entity === null, 'wrongTarget');
  return hasTarget ? [verb, entity] : [verb];
}

function planMinigame(state, verb, entity, selection) {
  if (verb === 'mg-start') return selection === undefined && typeof entity === 'string' &&
    towerMinigameEntry(state) === entity ? allow() : deny('wrongScene');
  const { scene } = state.activeLeg;
  if (scene.kind !== 'minigame') return deny('wrongScene');
  const action = minigameAction(scene, verb, entity, selection);
  if (!allowsMinigameAction(scene, action)) return deny('invalidMinigameAction');
  if (verb === 'mg-claim') {
    const allowed = isCupGameId(scene.gameId) ?
      entity === 'gold' || entity === scene.view.prize?.id && acquire(state, 'event', 'kiln', entity) :
      entity === 'skip' || minigameUpgrade(state, entity);
    if (!allowed) return deny('invalidMinigameAction');
  }
  return allow();
}

function planUpstairs(state, verb, entity, selection, maxAct) {
  const leg = state.activeLeg;
  const { scene, peaceful, transit } = leg;
  const { kind } = scene;
  const plain = selection == null;
  if (kind === 'minigame' && isCupGameId(scene.gameId)) towerCupVersion(state);
  if ((verb === 'recall' || verb === 'return') && entity === null && plain) return allow({ quote: quoteReturn(state) }, true);
  if (isMinigameVerb(verb)) return planMinigame(state, verb, entity, selection);
  if (kind === 'minigame') return deny('invalidMinigameAction');
  // Movement between floors checks in at F20 first. The next loadout is a
  // separate embark, so transit cannot bypass or renew outbound principal.
  if (verb === 'next-floor' && plain && !authored(leg.world) && leg.routeKind === 'chronicle' && ['junction', 'district'].includes(kind)) {
    const destination = leg.world === 'kiln' ? sideDepth : 'tower:21';
    return (entity === null || entity === destination) && towerDestinations(state, { maxAct }).includes(destination) ?
      allow({ quote: quoteReturn(state), destination }, true) : deny('lockedDestination');
  }
  if (kind === 'fight') return deny('fightPending');
  if (kind === 'reward' || kind === 'clear') {
    if (verb === 'draft' && entity === null && (plain || scene.draft.includes(selection) &&
        acquire(state, kind === 'clear' ? 'settlement' : 'draft', leg.world, selection))) {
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
  const event = currentTowerEvent(state);
  const service = serviceAt(state);
  const target = targetsFor(state, node, event).find(target => target.id === entity);
  if (['talk', 'observe'].includes(verb)) {
    if (!plain || target?.entityKind !== (verb === 'talk' ? 'character' : 'object')) return deny('wrongTarget');
    const { world, star } = packOf(state);
    const side = service ? (star === 0 ? 'order' : 'chaos') : 'contested';
    const hostility = towerPriorHostility(state, world, star, target.group);
    return { ...allow(), readOnly: true, lore: target.lore ?? EXPEDITION_LORE[`lore.${world}.${entity}.${side}`], hostility,
      ...(hostility.length && target.hostilityLore && { hostilityLore: target.hostilityLore }) };
  }
  if (verb === 'attack' || verb === 'duel') {
    if (peaceful) return deny('peacefulStop');
    if (!plain || (!event && node?.type !== 'endpoint') || (verb === 'duel' && node?.type !== 'endpoint')) return deny('wrongScene');
    const attack = towerAttackPlan(state, node, event, entity);
    return attack.allowed ? allow({ attack: { ...attack, encounter: towerEncounter(attack.encounter, themedDepth(state)) } }, true) : attack;
  }
  if (peaceful && ['freight', 'deliver'].includes(verb)) return deny('peacefulStop');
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
    const offer = towerStock(state).find(offer => offer.slot === entity);
    if (!offer || offer.sold || offer.unavailable) return deny('unavailableStock');
    return wallet(leg) >= offer.price ? allow({ offer }, true) : deny('notEnoughGold');
  }
  if (kind === 'rest' && entity === null) {
    const { maxHP, tracks } = state.base;
    if (verb === 'stillness' && leg.world === 'act3' && plain) return leg.stillnessUsed ? deny('stillnessUsed') :
      allow({ heal: Math.min(maxHP - leg.hp, Math.ceil(maxHP * 0.30)), curseImmunity: 1 }, true);
    if (verb === 'rest' || verb === 'smith' && leg.world === 'act3') {
      if (plain && verb === 'rest') return allow({ heal: restHeal(leg.hp, maxHP, tracks.cauldron) }, true);
      return !plain && canUpgrade(state, selection) ? allow({ upgrade: selection, heal: smithHeal(leg.hp, maxHP, tracks.bandaging) }, true) : deny('invalidUpgrade');
    }
  }
  if (!peaceful && node?.type === 'endpoint' && plain) {
    const { deliver: quote } = towerQuotes(state);
    if (verb === 'freight' && entity === quote.itemId && quote.freight) {
      return wallet(leg) >= quote.freight ? allow({ freight: quote.itemId, quote }, true) : { ...deny('notEnoughGold'), params: { quote } };
    }
    if (verb === 'deliver' && target?.entityKind === 'object') {
      const reason = state[arcPorts]?.deliver?.(state);
      if (reason) return deny(reason);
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
  const bargain = towerEventPlan(eventView, eventContext(state, node), choice, target, selection);
  if (!bargain.allowed) return bargain;
  const linked = scene.address === 'central-lab' ? BOX : scene.address === 'junk-shop' ? RING : null;
  const warning = view.items.includes(linked) && !choice.effects.some(effect =>
    effect.type === 'linked' && ['decode', 'memorial'].includes(effect.itemId)) ? { closesAddressWith: linked } : null;
  return allow({ bargain, warning }, true);
}

const validGold = value => Number.isSafeInteger(value) && value >= 0;
const withRank = card => isMasterworkCard(card.cardId) ? { ...card, forgeRank: masterworkRank(card) } : card;
const smithFace = card => isMasterworkCard(card.cardId) ?
  { ...card, forgeRank: masterworkRank({ forgeRank: masterworkRank(card) + 1 }) } : { ...card, upgraded: true };
const viableCard = (card, heroId) => {
  const def = resolveCardDefinition(towerCardDefinition(card.cardId, heroId), card.upgraded);
  return { rare: def.rarity === 'rare', damage: def.effects.some(effect => effect.amount > 0 &&
    (effect.target === 'all-enemies' || (effect.target !== 'self' && ['single-enemy', 'all-enemies'].includes(def.targetMode) &&
      (effect.target === 'target' || effect.type === 'attack'))) &&
    (effect.type === 'attack' || effect.type === 'status' && effect.status === 'poison')) };
};

// Same physical slot and viability rules as F20 Hamlet, with the Masterwork
// face chosen before Instruction checks. Originals never leave the vault.
function checkoutLoadoutLoans(state, loadout, destination) {
  const { base, heroId } = state;
  const jobId = jobOf(state);
  const { upgradedStarterIds = [], vaultCardIds = [], relicIds = [], activeKeepsake = null, principal = 0 } = loadout;
  const orderedIds = ids => Array.isArray(ids) && [...ids].every(id => typeof id === 'string' && id.length) && new Set(ids).size === ids.length;
  need([upgradedStarterIds, vaultCardIds, relicIds].every(orderedIds), 'invalidSelection');
  need(validGold(principal) && principal <= Math.min(MAX_EMBARK_PRINCIPAL, base.treasury), 'invalidPrincipal');
  need(upgradedStarterIds.every(id => base.core.some(card => card.id === id && card.upgraded)), 'invalidStarter');
  const level = base.tracks.instruction;
  const maxExtra = HAMLET_TRACKS['card-case'].levels[base.tracks['card-case']];
  const maxRare = HAMLET_TRACKS.instruction.levels[level].rareMax;
  const outbound = card => isMasterworkCard(card.cardId) ? masterworkLoanFace(card, level) : card;
  const rarity = card => towerCardDefinition(card.cardId, heroId).rarity;
  const eligible = card => card && instructionAllows(level, { rarity: rarity(card), upgraded: card.upgraded });
  const vault = vaultCardIds.map(id => base.vaultCards.find(card => card.id === id));
  const canLoan = card => !jobId || canEmbark(jobId, card);
  need(vault.every(card => canLoan(card) && classifyTowerCard(card, heroId) === 'ordinary'), 'invalidVaultCard');
  need(!jobId || base.core.every(card => canEmbark(jobId, card, { core: true })), 'invalidCore');
  const picks = vault.map(outbound);
  const extras = upgradedStarterIds.length + picks.length;
  const rare = picks.filter(card => card && rarity(card) === 'rare').length;
  need(extras <= maxExtra, 'cardCaseCapacity');
  need(picks.every(eligible) && rare <= maxRare && (!upgradedStarterIds.length || instructionAllows(level, { rarity: 'common', upgraded: true })),
    'instructionTier');
  need(relicIds.every(id => base.vaultRelics.includes(id) && ['ordinary', 'story-rare'].includes(classifyTowerRelic(id).kind)), 'invalidRelic');
  need(relicIds.length <= HAMLET_TRACKS.rack.levels[base.tracks.rack], 'rackCapacity');
  const relicCount = rarity => relicIds.filter(id => classifyTowerRelic(id).rarity === rarity).length;
  need(appraisalAllows(base.tracks.appraisal, { uncommonCount: relicCount('uncommon'), rareCount: relicCount('rare') }), 'appraisalTier');
  need(activeKeepsake === null || ACTIVE_KEEPSAKES.includes(activeKeepsake) && base.keepsakes.includes(activeKeepsake), 'invalidActiveKeepsake');
  const originals = [...base.core.map(card => ({ ...card, upgraded: upgradedStarterIds.includes(card.id) })), ...picks];
  const needsDamage = !originals.some(card => viableCard(card, heroId).damage);
  const shortfall = Math.max(0, 5 - originals.length, Number(needsDamage));
  if (shortfall > 0 && maxExtra - extras >= shortfall) {
    const remaining = base.vaultCards.filter(card => !vaultCardIds.includes(card.id) && canLoan(card)).map(outbound).filter(eligible)
      .map(card => viableCard(card, heroId));
    const possible = remaining.filter(card => !card.rare).length + Math.min(maxRare - rare, remaining.filter(card => card.rare).length);
    need(!(possible >= shortfall && (!needsDamage || remaining.some(card => card.damage && (!card.rare || rare < maxRare)))), 'needsVaultPick');
  }
  const training = Array.from({ length: shortfall }, (_, i) => ({ id: `train-${i + 1}`,
    cardId: i === 0 && needsDamage ? 'strike' : 'defend', upgraded: false, temporary: true }));
  const { linkedJamId, keepsakes } = base;
  const jam = linkedJamId === null ? [] : [{ id: linkedJamId, cardId: FREQUENCY_JAM.id, upgraded: false }];
  need(!jobId || [...jam, ...base.curses, ...training].every(card => canEmbark(jobId, card, { linkedJamId, training: true })),
    'invalidSpecialCard');
  const ownedLoans = { cardIds: originals.map(card => card.id), relicIds, keepsakeIds: keepsakes, linkedJamId };
  const treasuryAfter = base.treasury - principal;
  const loans = { base: { ...base, treasury: treasuryAfter }, deck: [...originals, ...jam, ...base.curses, ...training],
    lockedLoadout: structuredClone({ upgradedStarterIds, vaultCardIds, relicIds, activeKeepsake, principal }),
    combatItems: [...relicIds, ...(activeKeepsake === null ? [] : [activeKeepsake])], principal, ownedLoans: structuredClone(ownedLoans),
    entry: { kind: 'loan', ownedLoans: structuredClone(ownedLoans), principal, treasuryAfter } };
  const params = { ...destination, loans };
  return state[arcPorts]?.loans?.(state, params) ?? params;
}

function salvageVault(base, kind, id, heroId, jobId) {
  const card = kind === 'card' && base.vaultCards.find(card => card.id === id);
  const rarity = kind === 'card' ? (classifyTowerCard(card, jobId ? undefined : heroId) === 'ordinary' &&
    (jobId ? storyCardDefinition(card.cardId) : towerCardDefinition(card.cardId, heroId))?.rarity) :
    base.vaultRelics.includes(id) && classifyTowerRelic(id).kind === 'ordinary' && classifyTowerRelic(id).rarity;
  const gold = (kind === 'card' ? CARD_SALVAGE_PRICES : RELIC_SALVAGE_PRICES)[rarity];
  need(gold && validGold(base.treasury + gold), 'notSalvageable');
  const treasuryAfter = base.treasury + gold;
  return { base: { ...base, treasury: treasuryAfter, ...(card ? { vaultCards: base.vaultCards.filter(item => item.id !== id) } :
    { vaultRelics: base.vaultRelics.filter(item => item !== id) }) },
  entry: { kind: 'salvage', itemKind: kind, id, ...(card ? { cardId: card.cardId } : { relicId: id }), gold, treasuryAfter } };
}

function embarkPlan(state, entity, selection, maxAct) {
  shape(selection ?? {}, [], ['routeKind', 'loadout', 'principal'], path);
  const { routeKind = 'chronicle', loadout = {}, principal } = selection ?? {};
  need(loadout && [Object.prototype, null].includes(Object.getPrototypeOf(loadout)), 'invalid loadout');
  shape(loadout, [], ['upgradedStarterIds', 'vaultCardIds', 'relicIds', 'activeKeepsake', 'principal'], path);
  need(principal === undefined || loadout.principal === undefined || loadout.principal === principal, 'conflicting principal');
  const carrying = principal === undefined ? loadout : { ...loadout, principal };
  if (routeKind !== 'chronicle' && routeKind !== 'commission') return deny('unknownRouteKind');
  const echo = routeKind === 'commission';
  if (!echo && state.unlockedDepths.includes(entity) && !towerDepthImplemented(entity, maxAct)) return deny('unimplementedDepth');
  if (!(echo ? towerCommissionPacks(state, { maxAct }) : towerDestinations(state, { maxAct })).includes(entity)) return deny('lockedDestination');
  const pack = echo && towerFloorPack(entity);
  const route = !echo ? towerEmbarkRoute(state, entity) : authored(pack.world) ? TOWER_ROUTES[entity] :
    pack.world === 'kiln' ? kilnRouteForStar(pack.star) : towerRoute(sideDepth, null, pack.star);
  need(route, 'unknown route');
  const { depthId, routeId, sourcePackId: packId, world } = route;
  return allow(checkoutLoadoutLoans(state, carrying, { routeKind, packId, world, depthId, routeId }), true);
}

function plan(state, verb, entity, selection, maxAct) {
  if (state.activeLeg) return enabledLeg(state, maxAct) ? planUpstairs(state, verb, entity, selection, maxAct) : deny('unimplementedDepth');
  if (verb === 'embark') return embarkPlan(state, entity, selection, maxAct);
  if (selection != null) return deny('invalidSelection');
  const base = state.base;
  switch (verb) {
    case 'upgrade-track': return allow({ camp: upgradeTrack(base, entity) }, true);
    case 'salvage-card': return allow({ camp: salvageVault(base, 'card', entity, state.heroId, jobOf(state)) }, true);
    case 'salvage-relic': return allow({ camp: salvageVault(base, 'relic', entity, state.heroId) }, true);
    case 'infirmary-aid': return entity === null ? allow({ camp: buyInfirmaryAid(base) }, true) : deny('wrongTarget');
    default: return deny('wrongScene');
  }
}

export function resolveTowerVerb(state, verbId, entityId = null, selection, { maxAct = 3 } = {}) {
  let result;
  try { result = plan(state, verbId, entityId, selection, maxAct); }
  catch (error) { return { ...deny(error.message), command: null }; }
  if (!result.allowed || result.readOnly) return { ...result, command: null };
  const { camp, loans, node, attack, bargain, ...params } = result.params;
  if (camp) params.camp = camp.entry;
  if (loans) params.loadout = loans.lockedLoadout;
  if (state.kilnMode === 'tower' && !state.kilnBranch) {
    if (loans && result.params.routeKind === 'chronicle' && result.params.depthId === 'tower:21') params.firstClearBranches = firstClearNotice;
    if (state.activeLeg?.routeKind === 'chronicle' && state.activeLeg.depthId === 'tower:21') {
      if (attack?.quote) params.nextStop = firstClearNotice.duel;
      if (verbId === 'deliver') params.nextStop = firstClearNotice.deliver;
    }
  }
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
  const leg = next.activeLeg;
  // Declining Stillness at the first Rest does not move the offer to a later Rest.
  if (leg.world === 'act3' && leg.scene.kind === 'rest') leg.stillnessUsed = true;
  patchRow(next, { done: true, receipt });
  leg.scene = { kind: 'map' };
}
function unlockPacks(next, ...packs) {
  const old = next.chronicleLedger.unlockedPacks;
  if (packs.some(id => !old.includes(id))) next.chronicleLedger = { ...next.chronicleLedger, unlockedPacks: [...new Set([...old, ...packs])] };
}
function embark({ next, audit }, { routeKind, packId, world, depthId, routeId, loans }) {
  const echo = routeKind === 'commission';
  const pack = towerFloorPack(packId);
  const routeKey = echo ? `echo:${next.nextCommissionNo}:${packId}` : packId ?? 'preview';
  const route = echo ? next.openCommission ?? { ...freshRoute(packId), commissionNo: next.nextCommissionNo } :
    next.chronicleLedger.routes[routeKey] ?? freshRoute(packId);
  const { deck, combatItems, ownedLoans, lockedLoadout, principal, base } = loans;
  const transit = pack.layout === 'climb11' && route.clear !== null;
  const revisit = transit && !echo && (authored(world) || world === 'kiln' && next.kilnMode === 'tower');
  const peaceful = pack.layout !== 'climb11' || revisit;
  const jobId = jobOf(next);
  const aids = transit ? [] : route.aids;
  need(!jobId || aids.every(card => canEmbark(jobId, card, { worldId: world, aidIds: aids.map(aid => aid.id) })), 'invalidRouteAid');
  next.base = base;
  next.activeLeg = { ...(jobId && { jobId }), legId: `leg-${next.revision + 1}`, routeKind, routeKey, packId, sourcePackId: packId, depthId, routeId,
    world, peaceful, transit, ...(world === 'act3' && { stillnessUsed: false, curseImmunity: 0 }),
    lockedLoadout, ownedLoans, consumedLoans: [], newCargo: [], upgradeDeltas: [], autoVaultedStoryRares: [],
    nextSpoil: 1, principalLeft: principal, earnedLeft: 0, scheduledWinsThisLeg: 0,
    routeFreight: route.routeFreight, hp: base.hp, deck: [...deck, ...aids], combatItems,
    scene: revisit ? { kind: 'revisit' } : pack.layout === 'district4' ? { kind: 'district', address: null } :
      route.rows.length && !transit ? { kind: 'map' } : { kind: 'junction' } };
  if (pack) setRoute(next, route);
  if (!echo && !peaceful && !authored(world)) unlockPacks(next, packId);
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
  need(acquire(tx.next, from, node.world, card.cardId), 'invalidJobGrant');
  need(!masterworkOwned(tx.next, card.cardId), 'duplicate Masterwork');
  card = withRank(card);
  addSpoil(tx, { kind: 'card', card }, node, from);
  tx.next.activeLeg.deck = [...tx.next.activeLeg.deck, card];
}
function relicLoot(tx, relicId, node, from) {
  const leg = tx.next.activeLeg;
  need(!owned(tx.next).includes(relicId), 'duplicate relic');
  addSpoil(tx, { kind: 'relic', relicId }, node, from);
  leg.combatItems = [...leg.combatItems, relicId];
}
function upgradeSpoil(tx, card, node, from, forgeRankDelta = 1) {
  const { activeLeg: leg, base } = tx.next;
  const loaned = leg.ownedLoans.cardIds.includes(card.id);
  if (isMasterworkCard(card.cardId)) {
    const delta = leg.upgradeDeltas.find(spoil => spoil.instanceId === card.id);
    if (loaned && !delta) addSpoil(tx, { kind: 'upgradeDelta', instanceId: card.id, forgeRankDelta }, node, from);
    else {
      if (delta) leg.upgradeDeltas = leg.upgradeDeltas.map(spoil => spoil === delta ? { ...delta, forgeRankDelta: delta.forgeRankDelta + forgeRankDelta } : spoil);
      else leg.newCargo = leg.newCargo.map(spoil => spoil.card?.id === card.id ? { ...spoil, card } : spoil);
      tx.audit({ kind: 'forge', instanceId: card.id, sourceNodeId: node.id, sourceKind: from, forgeRankDelta });
    }
    return;
  }
  const ownsUpgrade = loaned && [...base.core, ...base.vaultCards].some(instance => instance.id === card.id && instance.upgraded);
  // A starter carried on its base face may already own the stored + face.
  if (loaned && !ownsUpgrade) {
    addSpoil(tx, { kind: 'upgradeDelta', instanceId: card.id }, node, from);
    return;
  }
  if (!loaned) leg.newCargo = leg.newCargo.map(spoil => spoil.card?.id === card.id ? { ...spoil, card } : spoil);
  tx.audit({ kind: 'upgrade', instanceId: card.id, sourceNodeId: node.id, sourceKind: from });
}
function smithUpgrade(tx, node, id) {
  const leg = tx.next.activeLeg;
  const card = smithFace(leg.deck.find(card => card.id === id));
  leg.deck = leg.deck.map(instance => instance.id === id ? card : instance);
  upgradeSpoil(tx, card, node, 'smith');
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
  if (kind === 'keepsake') {
    const result = commitLoanConsumption(next.base, leg.ownedLoans, leg.consumedLoans, { kind, id });
    next.base = result.base;
    leg.consumedLoans = result.consumedLoans;
    audit({ ...result.entry, sourceNodeId: node.id });
  } else if (loans.includes(id)) {
    const { base } = next;
    need(!leg.consumedLoans.some(item => item.kind === kind && item.id === id), 'alreadyConsumed');
    if (kind === 'card') {
      const card = [...base.core, ...base.vaultCards].find(card => card.id === id);
      need(ordinaryCard(card, next.heroId), 'notLoanedCard');
      next.base = { ...base, core: base.core.filter(card => card.id !== id), vaultCards: base.vaultCards.filter(card => card.id !== id) };
    } else {
      need(base.vaultRelics.includes(id) && ['ordinary', 'story-rare'].includes(classifyTowerRelic(id).kind), 'notLoanedRelic');
      next.base = { ...base, vaultRelics: base.vaultRelics.filter(item => item !== id) };
    }
    const consumed = [{ kind, id }];
    leg.consumedLoans = [...leg.consumedLoans, ...consumed];
    audit({ kind: 'consume', consumed, sourceNodeId: node.id });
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
    classifyTowerRelic(id).kind === 'keepsake' ? 'keepsake' : 'relic', id, node);
  const priorCards = new Map(before.deck.map(card => [card.id, card]));
  const remaining = new Set(after.deck.map(card => card.id));
  for (const card of before.deck) if (!isTrainingCard(card) && !remaining.has(card.id) && card.cardId !== FREQUENCY_JAM.id) {
    consume(tx, 'card', card.id, node);
  }
  leg.hp = after.hp;
  next.base = { ...next.base, maxHP: after.maxHP, nextId: after.nextCardId };
  for (const relicId of after.items.filter(id => !before.items.includes(id))) {
    const { kind, storyRare } = classifyTowerRelic(relicId);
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
    if (!prior && classifyTowerCard(card, next.heroId) === 'ordinary') addSpoil(tx, { kind: 'card', card }, node, 'event');
    if (prior && (!prior.upgraded && card.upgraded || prior.forgeRank !== card.forgeRank)) {
      upgradeSpoil(tx, card, node, 'event', card.forgeRank === undefined ? undefined : card.forgeRank - masterworkRank(prior));
    }
  }
  const afterCards = new Map(after.deck.map(card => [card.id, card]));
  leg.deck = [...before.deck.flatMap(card => {
    const retained = isTrainingCard(card) ? card : afterCards.get(card.id);
    return retained ? [retained] : [];
  }), ...after.deck.filter(card => !priorCards.has(card.id))];
  const curses = leg.deck.filter(card => classifyTowerCard(card, next.heroId) === 'countdown-curse');
  next.base = { ...next.base, curses };
  if (!leg.peaceful) patchRoute(next, { aids: leg.deck.filter(card => towerFloorSkill(card.cardId)) });
}

// quoteHamletReturn owns the retention, insurance and HP rules. The first
// Tower stipend is credited at the clear, even if a final draft is pending.
export function quoteReturn(state, reason = returnReason(state), { finalDraftCardId = null } = {}) {
  need(finalDraftCardId === null || acquire(state, 'settlement', state.activeLeg?.world, finalDraftCardId), 'invalidJobGrant');
  need(!masterworkOwned(state, finalDraftCardId), 'duplicate Masterwork draft');
  const paidAtClear = state.activeLeg.scene.firstKilnClear && state.kilnMode === 'tower';
  const quote = quoteHamletReturn(paidAtClear ? { ...state, firstPay: false } : state, reason, { finalDraftCardId });
  const treasuryCredit = quote.principalReturned + quote.earnedReturned - (paidAtClear ? quote.firstKilnPay : 0);
  return deepFreeze({ ...quote, treasuryCredit, eligibleSpoils: isMasterworkCard(finalDraftCardId) ?
    quote.eligibleSpoils.map(spoil => spoil.card?.id === state.activeLeg.scene.draftInstanceId ? { ...spoil, card: withRank(spoil.card) } : spoil) :
    quote.eligibleSpoils });
}

function settleReturn(state, claim) {
  shape(claim, ['legId', 'revision', 'reason'], ['keptIds', 'finalDraftCardId', 'commissionRelicId'], path);
  const { legId, revision, reason, keptIds = [], finalDraftCardId = null, commissionRelicId = null } = claim;
  need(state.activeLeg?.legId === legId && state.revision === revision && revision < MAX_WORLD_REVISION, 'stale leg or revision');
  let minigameReceipt;
  if (state.activeLeg?.scene.kind === 'minigame') {
    const tx = transaction(state);
    if (isCupGameId(state.activeLeg.scene.gameId)) towerCupVersion(state);
    commitMinigame(tx, ['mg-forfeit']);
    state = tx.flush();
    minigameReceipt = rowOf(state).receipt[1];
  }
  const { activeLeg: leg, base } = state;
  const quote = quoteReturn(state, reason, { finalDraftCardId });
  const { eligibleSpoils, keepCap, hpAfterAid, principalReturned, earnedReturned, firstKilnPay, autoVaultedStoryRares } = quote;
  const eligibleIds = new Set(eligibleSpoils.map(spoil => spoil.id));
  need(Array.isArray(keptIds) && Reflect.ownKeys(keptIds).length === keptIds.length + 1 &&
    new Set(keptIds).size === keptIds.length && keptIds.length <= keepCap && [...keptIds].every(id => eligibleIds.has(id)), 'invalid spoil selection');
  const kept = eligibleSpoils.filter(spoil => isClear(reason) || reason === 'peaceful-return' || keptIds.includes(spoil.id));
  const lostIds = eligibleSpoils.filter(spoil => !kept.includes(spoil)).map(spoil => spoil.id);
  const entries = [];
  if (finalDraftCardId !== null) entries.push({ kind: 'loot', spoil: eligibleSpoils.at(-1) });
  const commissionClear = isEcho(leg) && isClear(reason);
  if (commissionRelicId !== null) {
    need(commissionClear && quote.commissionRelics.includes(commissionRelicId) && !owned(state).includes(commissionRelicId), 'invalid commission relic');
    const spoil = { id: `${legId}:clear-relic`, kind: 'relic', relicId: commissionRelicId,
      sourceNodeId: leg.scene.nodeId, sourceKind: 'commission-clear' };
    kept.push(spoil);
    entries.push({ kind: 'loot', spoil });
  }
  if (commissionClear) entries.push({ kind: 'commission-clear', commissionNo: state.openCommission.commissionNo, packId: leg.packId, outcome: reason });
  const localCard = card => card && !hamletCardDefinition(card.cardId, state.heroId);
  const localRelic = id => id === thinAnvilOffer.id || authored(towerRelicDefinition(id)?.world);
  const towerSpoils = kept.filter(spoil => localCard(spoil.card) || localRelic(spoil.relicId) ||
    spoil.kind === 'upgradeDelta' && localCard(base.vaultCards.find(card => card.id === spoil.instanceId)));
  const hamletSpoils = kept.filter(spoil => !towerSpoils.includes(spoil));
  const paid = state.kilnMode === 'tower' && leg.scene.firstKilnClear ? firstKilnPay : 0;
  const reconciled = reconcileReturnedLoans(base, { ownedLoans: leg.ownedLoans, consumedLoans: leg.consumedLoans,
    keptSpoils: hamletSpoils.filter(spoil => spoil.kind !== 'upgradeDelta'),
    keptUpgradeDeltas: hamletSpoils.filter(spoil => spoil.kind === 'upgradeDelta'), autoVaultedStoryRares,
    principalReturned, earnedReturned: earnedReturned - paid, hpAfterAid });
  const nextBase = { ...reconciled, vaultCards: [...reconciled.vaultCards], vaultRelics: [...reconciled.vaultRelics] };
  for (const spoil of towerSpoils) {
    if (spoil.kind === 'card') {
      need(!isMasterworkCard(spoil.card.cardId) || !nextBase.vaultCards.some(card => card.cardId === spoil.card.cardId), 'duplicate vaulted Masterwork');
      nextBase.vaultCards.push(spoil.card);
    } else if (spoil.kind === 'relic') nextBase.vaultRelics.push(spoil.relicId);
    else {
      const i = nextBase.vaultCards.findIndex(card => card.id === spoil.instanceId);
      need(i >= 0 && leg.ownedLoans.cardIds.includes(spoil.instanceId), 'missing original card');
      const card = nextBase.vaultCards[i];
      nextBase.vaultCards[i] = isMasterworkCard(card.cardId) ?
        { ...card, forgeRank: masterworkRank({ forgeRank: masterworkRank(card) + spoil.forgeRankDelta }) } : { ...card, upgraded: true };
    }
  }
  // Preserve acquisition order even when shared reconciliation and Tower
  // reconciliation handle different items in the same transaction.
  const sortCargo = (items, prior, id) => {
    const ids = [...prior.map(id), ...kept.map(spoil => spoil.card?.id ?? spoil.relicId), ...autoVaultedStoryRares];
    return items.sort((a, b) => ids.indexOf(id(a)) - ids.indexOf(id(b)));
  };
  sortCargo(nextBase.vaultCards, base.vaultCards, card => card.id);
  sortCargo(nextBase.vaultRelics, base.vaultRelics, id => id);
  const lastReturn = { legId, reason, d: quote.d, rate: quote.rate, principalReturned, earnedReturned,
    keptIds: kept.map(spoil => spoil.id), lostIds, consumedIds: leg.consumedLoans.map(item => item.id),
    hpBeforeAid: quote.hpBeforeAid, hpAfterAid, firstKilnPay, ...(minigameReceipt && { minigameReceipt }) };
  entries.push({ kind: 'return', ...lastReturn, principalSpent: leg.lockedLoadout.principal - principalReturned,
    earnedLost: leg.earnedLeft - (earnedReturned - firstKilnPay), treasuryAfter: nextBase.treasury });
  const next = { ...state, activeLeg: { ...leg } };
  if (authored(leg.world) && routeOf(next).aids.length) patchRoute(next, { aids: [] });
  if (!commissionClear && (leg.scene.kind === 'reward' || leg.scene.kind === 'clear' && leg.scene.draft.length)) {
    patchRow(next, { done: true, draft: finalDraftCardId });
  }
  return deepFreeze({ ...next, revision: revision + 1, base: nextBase, activeLeg: null, lastReturn,
    firstPay: state.firstPay || firstKilnPay > 0, openCommission: commissionClear ? null : next.openCommission,
    nextCommissionNo: state.nextCommissionNo + Number(commissionClear),
    ledgerHead: { ...state.ledgerHead, pendingEntries: [...state.ledgerHead.pendingEntries,
      ...entries.map(entry => ({ ...entry, revision: revision + 1, legId }))] } });
}

function closeLeg(tx, selection = {}) {
  const { next, flush } = tx;
  return settleReturn(flush(), { ...selection, legId: next.activeLeg.legId, revision: next.revision, reason: returnReason(next) });
}
function markClear(tx, node, outcome, draft = []) {
  const { next } = tx;
  const leg = next.activeLeg;
  let firstKilnClear = false;
  if (authored(node.world)) {
    if (!isEcho(leg)) {
      need(!leg.transit && !next.milestones.some(seal => seal.depthId === leg.depthId), 'repeated floor clear');
      const act3 = node.world === 'act3';
      const floors = act3 ? ACT3_FLOORS : ACT2_FLOORS;
      const following = floors[floors.indexOf(packOf(next)) + 1]?.depthId;
      const milestone = { depthId: leg.depthId, branch: node.world, outcome };
      next.milestones = [...next.milestones, milestone];
      if (following) next.unlockedDepths = [...next.unlockedDepths, following];
      else if (act3) next.act3Complete = true;
      else {
        next.act2Complete = true;
        next.unlockedDepths = [...next.unlockedDepths, 'tower:27'];
      }
      if (act3) tx.audit({ kind: 'milestone', ...milestone });
    }
    leg.deck = leg.deck.filter(card => !towerFloorSkill(card.cardId));
    leg.routeFreight = null;
    patchRoute(next, { clear: outcome, aids: [], routeFreight: null });
  } else if (!isEcho(leg)) {
    const { world, star } = node;
    const first = !next.chronicleLedger.cleared[world];
    firstKilnClear = first && world === 'kiln';
    let newStar = star + (outcome === 'duel-win' ? -1 : 1);
    const unlockDepth = id => { if (!next.unlockedDepths.includes(id)) next.unlockedDepths = [...next.unlockedDepths, id]; };
    if (world === 'kiln' && next.kilnMode === 'tower') {
      need(!leg.transit && !next.milestones.some(seal => seal.depthId === leg.depthId), 'repeated floor clear');
      const branch = next.kilnBranch ?? (outcome === 'duel-win' ? 'duel' : 'deliver');
      next.kilnBranch = branch;
      next.milestones = [...next.milestones, { depthId: leg.depthId, branch, outcome }];
      const nextDepth = `tower:${Number(leg.depthId.split(':')[1]) + 1}`;
      unlockDepth(nextDepth);
      if (firstKilnClear) {
        unlockDepth(sideDepth);
        const treasuryAfter = next.base.treasury + FIRST_KILN_PAY;
        need(!next.firstPay && validGold(treasuryAfter), 'invalid first pay');
        next.base = { ...next.base, treasury: treasuryAfter };
        next.firstPay = true;
        tx.audit({ kind: 'first-pay', amount: FIRST_KILN_PAY, treasuryAfter });
      }
      newStar = towerRoute(nextDepth, branch)?.star ?? towerEpilogue(branch).star;
    }
    if (world === 'kiln') {
      if (firstKilnClear) unlockDepth(sideDepth);
      if ([0, 6].includes(newStar)) {
        unlockDepth('tower:24');
        next.act1Complete = true;
        next.epilogueRouteId = kilnRouteForStar(newStar).routeId;
      }
    }
    if (!leg.transit) patchRoute(next, { clear: outcome, aids: [] });
    next.stars = { ...next.stars, [world]: newStar };
    next.chronicleLedger = { ...next.chronicleLedger, cleared: { ...next.chronicleLedger.cleared, [world]: true } };
    unlockPacks(next, ...(isContestedEra(newStar) ? [storyPackId(world, newStar)] : []),
      ...(firstKilnClear && isContestedEra(next.stars.marsh) ? [storyPackId('marsh', next.stars.marsh)] : []));
  } else patchRoute(next, { clear: outcome, aids: [] });
  const excluded = owned(next);
  const commissionRelics = isEcho(leg) ? factionsFor(node.world).flatMap(faction => {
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
  next.base = { ...next.base, curses: leg.deck.filter(card => classifyTowerCard(card, next.heroId) === 'countdown-curse') };
  if (curses.cleared.length) record?.({ operation: 'announcement', key: 'eraCurseCleared', instanceIds: curses.cleared });
  const defeat = phase === COMBAT_PHASES.DEFEAT;
  if (!leg.transit && rowOf(next).firstTerminal == null) patchRow(next, { firstTerminal: defeat ? 'defeat' : 'win' });
  if (defeat) return closeLeg(tx);
  const { type } = node;
  audit({ kind: 'win', nodeId: node.id, nodeKind: type, routeKind: leg.routeKind, packId: leg.packId });
  leg.hp = carriedTowerHP(fight.entryHP, fight.combat);
  if (!leg.transit) patchRow(next, { won: true });
  if (type === 'event') {
    const bargain = towerAttackPlan(next, node, node.event, fight.origin.targetId);
    need(bargain.allowed, 'invalid victory reward');
    applyEvent(tx, bargain, node);
    advance(next, ['event-win', fight.origin.targetId]);
    return tx.publish();
  }
  if (leg.transit) return markClear(tx, node, 'duel-win');
  const rowOneCache = !isEcho(leg) && node.r === 1 && !Object.values(next.chronicleLedger.routes).some(route =>
    route.packId !== leg.packId && towerFloorPack(route.packId).world === node.world && route.rows[0]?.won);
  const excluded = owned(next);
  let offer;
  if (!isEcho(leg) && !towerRelicAdditions(node.world, themedDepth(next)).length) {
    offer = eraVictoryOffer({ ...next, items: excluded }, node, { cache: rowOneCache });
  }
  else {
    const rng = (...domain) => nodeRng(next, node, ...domain);
    const [a, b] = factionsFor(node.world);
    const gold = rng('payout', 0).nextInt(...VICTORY_GOLD[type]);
    const relic = type === 'normal' ? rowOneCache ? pickRelic(next, node, a, 'common', excluded, ['drop', 0], true) : null :
      type === 'endpoint' ? pickRelic(next, node, b, 'rare', excluded, ['drop', 0]) :
        pickRelic(next, node, node.r === 2 ? (node.world === 'kiln' ? a : b) : rng('drop-faction', 0).pick([a, b]),
          rng('drop-tier', 0).nextInt(1, 4) <= 3 ? 'uncommon' : 'rare', excluded, ['drop', 0]);
    offer = { gold, relic };
  }
  const payout = next[arcPorts]?.payout?.(next, node, offer.gold) ?? offer.gold;
  changeGold(tx, payout, node.id, 'combat');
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

// Definitions follow the loan, not the current world; only aid is floor-bound.
const localCombatCards = [...ACT2_LOCAL_CARDS, ...ACT3_LOCAL_CARDS];
function combatOptions(leg) {
  return { cards: localCombatCards, modifiers: [...act2Modifiers(leg.combatItems), ...act3Modifiers(leg.combatItems)],
    ...(authored(leg.world) && { boundCards: authoredWorlds[leg.world].boundSkills.map(skill => skill.card) }) };
}
function beginFight(tx, node, encounter, record, targetId = null, assistDef = null) {
  const { next } = tx;
  const leg = next.activeLeg;
  const origin = { nodeId: node.id, encounter, targetId, assistDef,
    ...(leg.world === 'act3' && { curseImmunity: leg.curseImmunity }) };
  // The leg spends its ward at the boundary; the fight can block one injection.
  if (leg.world === 'act3') leg.curseImmunity = 0;
  // Story checks see every keepsake; combat sees only the active loadout.
  const scene = startTowerCombat({ ...economy(next), items: leg.combatItems }, node, encounter, {
    ...combatOptions(leg), curseImmunity: origin.curseImmunity, visit: leg.routeKey, targetId, assistDef,
    startRng: nodeRng(next, node, 'combat', targetId) }, record);
  leg.scene = { ...scene, col: node.col, origin };
  if (scene.combat.phase === COMBAT_PHASES.PLAYER && next[arcPorts]?.opening) {
    const { block, energy, refitId } = next[arcPorts].opening(next, node);
    origin.opening = { block, energy, refitId };
    applyOpening(leg.scene, origin.opening, record);
  }
  return settleFight(tx, node, record);
}

function arcBlock(player, amount, id, record) {
  const before = player.block;
  player.block += amount;
  if (amount) record?.({ operation: 'block', source: { kind: 'arc', id }, before, after: player.block });
}

function applyOpening(fight, { block, energy, refitId }, record) {
  need(validGold(block) && validGold(energy) && (refitId === null || typeof refitId === 'string'), 'invalid opening');
  fight.combat.player.energy += energy;
  arcBlock(fight.combat.player, block, 'opening', record);
}

// towerSetup preserves the deck instance ID. Run before card effects so
// preview, replay and even a lethal play see the same one-time gain.
function playHooks(state) {
  const refitId = state[arcPorts] && state.activeLeg.scene.origin.opening?.refitId;
  if (!refitId || !state.activeLeg.deck.some(card => card.id === refitId)) return;
  return {
    beforePlay({ fight, record }, { instance, trace }) {
      if (instance.id !== refitId || fight.tower.refitUsed) return;
      fight.tower.refitUsed = true;
      arcBlock(fight.combat.player, 3, 'refit', record);
      if (trace) trace.blockGain += 3;
    },
  };
}

function guardFight(fight, record) {
  const { combat, inputs } = fight;
  need(combat.phase === COMBAT_PHASES.PLAYER && combat.player.energy >= 1, 'guard unavailable');
  need(inputs.length < MAX_ERA_INPUTS - 1 && !inputs.some(([op]) => op === 'arc-guard'), 'guard exhausted');
  const player = { ...combat.player, energy: combat.player.energy - 1 };
  arcBlock(player, 4, 'guard', record);
  return { ...fight, combat: { ...combat, player }, inputs: [...inputs, ['arc-guard']] };
}

export function replayTowerFight(state, record) {
  const leg = state.activeLeg;
  const scene = leg?.scene;
  need(scene?.kind === 'fight', 'no combat origin');
  const node = currentNode(state);
  const { encounter, targetId, assistDef } = scene.origin;
  let fight = startTowerCombat({ ...economy(state), hp: scene.entryHP, items: leg.combatItems }, node, encounter,
    { ...combatOptions(leg), curseImmunity: scene.origin.curseImmunity, visit: leg.routeKey, targetId, assistDef,
      startRng: restoreRng(scene.startRng) }, record);
  if (Object.hasOwn(scene.origin, 'opening')) {
    need(state[arcPorts], 'unbound opening');
    applyOpening(fight, scene.origin.opening, record);
  }
  const hooks = playHooks(state);
  for (const input of scene.inputs) {
    const [op, instanceId, target] = input;
    if (op === 'arc-guard') {
      need(state[arcPorts] && input.length === 1, 'invalid guard input');
      fight = guardFight(fight, record);
    } else if (op === 'end') fight = endTowerTurn(fight, record);
    else {
      need(op === 'play', 'unknown combat input');
      fight = playTowerCard(fight, instanceId, target, leg.combatItems, record, hooks);
    }
  }
  return deepFreeze({ ...fight, origin: scene.origin, col: scene.col, inputs: scene.inputs });
}
export function previewTowerPlay(state, instanceId, targetId = null) {
  need(state.activeLeg?.scene.kind === 'fight', 'no active combat');
  return forecastPlay(state.activeLeg.scene, instanceId, targetId, state.activeLeg.combatItems, playHooks(state));
}
export function previewTowerRunEndTurn(state) {
  need(state.activeLeg?.scene.kind === 'fight', 'no active combat');
  return previewTowerEndTurn(state.activeLeg.scene);
}

function commitMinigame(tx, action) {
  const { next, audit } = tx;
  const { scene, plan } = playMinigame(next.activeLeg.scene, action, { upgrade: id => minigameUpgrade(next, id) });
  if (scene) { next.activeLeg.scene = scene; return; }
  const node = currentNode(next);
  if (plan.effects.length) {
    const view = economy(next);
    view.deck = view.deck.filter(card => !isTrainingCard(card));
    const bargain = towerEventPlan(view, { ...eventContext(next, node), offeredCardId: plan.offeredCardId },
      { id: plan.receipt.gameId, effects: plan.effects }, null, plan.selection);
    need(bargain.allowed, bargain.reasonKey);
    applyEvent(tx, bargain, node);
  }
  advance(next, ['minigame', plan.receipt]);
  audit({ kind: 'minigame', sourceNodeId: node.id, ...plan.receipt });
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
  if (verbId === 'mg-start') {
    const context = isCupGameId(entityId) ? towerCupContext(state, entityId) :
      { seed: state.seed, source: leg.routeId, r: scene.r, col: scene.col,
        ...(entityId === FORGE_OVERHEAT && { upgrades: towerMinigameUpgrades(state) }) };
    leg.scene = openMinigame(entityId, context);
    if (isCupGameId(entityId)) need(leg.scene.view.prize?.id === previewCupPrize(entityId, context)?.id, 'invalidCupPrize');
    patchRow(next, { gameId: entityId });
    return tx.publish();
  }
  if (isMinigameVerb(verbId)) {
    commitMinigame(tx, minigameAction(scene, verbId, entityId, selection));
    return tx.publish();
  }
  if (params.node) {
    const node = params.node;
    const { r, col, type } = node;
    if (rowOf(next)?.r !== r) {
      const row = { r, col, done: false, won: false, firstTerminal: null, attack: null };
      if (type === 'shop') Object.assign(row, { stock: makeShop(next, node), sold: [] });
      patchRoute(next, { rows: [...routeOf(next).rows, row] });
    }
    if (type === 'normal' || type === 'elite') {
      const encounter = authored(node.world) ? node.card : towerEncounter(resolveFloorCard(node.card), themedDepth(next));
      return beginFight(tx, node, encounter, record);
    }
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
    case 'stillness':
      leg.hp += params.heal;
      leg.curseImmunity = params.curseImmunity;
      advance(next, ['stillness']);
      break;
    case 'rest': case 'smith': {
      if (params.upgrade) smithUpgrade(tx, node, params.upgrade);
      leg.hp += params.heal;
      advance(next, ['rest', params.upgrade ?? null]);
      break;
    }
    case 'freight':
      changeGold(tx, -params.quote.freight, node.id, 'freight');
      freight(tx, node, params.freight);
      break;
    case 'deliver': {
      const reason = next[arcPorts]?.deliver?.(next);
      need(!reason, reason);
      changeGold(tx, -params.quote.total, node.id, 'deliver');
      freight(tx, node, null);
      if (!leg.transit) patchRow(next, { done: true, receipt: ['deliver'] });
      return markClear(tx, node, 'deliver');
    }
    default: need(false, 'unhandled verb');
  }
  return tx.publish();
}

// K owns the outer action and revision. Supply only this substep's receipts.
export function applyArcEffect(tower, effect, record) {
  const ports = tower[arcPorts];
  need(schemaOk(tower) && typeof ports?.effect === 'function', 'unbound arc effect');
  const reason = ports.effect(tower, effect);
  need(reason === null, reason ?? 'invalid arc effect');
  const tx = transaction(tower);
  const { next } = tx;
  const leg = next.activeLeg;
  const row = rowOf(next);
  const node = currentNode(next);
  need(row && !row.done && !leg.peaceful && !leg.transit && node?.r === row.r && node.col === row.col, 'inactive row');
  const { scene } = leg;
  switch (effect.kind) {
    case 'smith': {
      shape(effect, ['kind', 'id', 'cost'], [], path);
      need(scene.kind === 'shop' && node.type === 'shop' && node.r === 4 && !row.sold.includes('arc-smith'), 'smith unavailable');
      need(effect.cost === 25 && wallet(leg) >= 25, 'invalid smith payment');
      need(typeof effect.id === 'string' && canUpgrade(next, effect.id), 'invalidUpgrade');
      changeGold(tx, -25, node.id, 'smith');
      smithUpgrade(tx, node, effect.id);
      patchRow(next, { sold: [...row.sold, 'arc-smith'] });
      break;
    }
    case 'work':
      shape(effect, ['kind', 'itemId'], [], path);
      need(scene.kind === 'rest' && node.type === 'rest' && node.r === 10 && !leg.routeFreight &&
        effect.itemId === freightFor(packOf(next)).id, 'work unavailable');
      freight(tx, node, effect.itemId);
      advance(next, ['work', effect.itemId]);
      break;
    case 'guard':
      shape(effect, ['kind', 'energy', 'block'], [], path);
      need(effect.energy === 1 && effect.block === 4 && scene.kind === 'fight' && scene.origin.nodeId === node.id &&
        [5, 7, 9].includes(node.r) && ['normal', 'elite'].includes(node.type), 'invalid guard');
      leg.scene = guardFight(scene, record);
      break;
    default: need(false, 'unknown arc effect');
  }
  const result = deepFreeze(tx.flush());
  return { tower: result, entries: result.ledgerHead.pendingEntries.slice(tower.ledgerHead.pendingEntries.length) };
}

const stampFields = ['type', 'campaignId', 'revision'];
function reduceTower(state, command, record, maxAct, replayingJournal) {
  need(schemaOk(state), 'wrong schema or rules');
  need(enabledLeg(state, maxAct), 'unimplementedDepth');
  if (state.activeLeg && isCupLeg(state.activeLeg) && state.activeLeg.scene.r === 6) {
    need(command && typeof command === 'object' && Reflect.ownKeys(command).every(key => {
      const field = Object.getOwnPropertyDescriptor(command, key);
      return field.enumerable && Object.hasOwn(field, 'value');
    }), 'invalid cup command fields');
  }
  need(command?.campaignId === state.campaignId && command.revision === state.revision, 'stale revision');
  need(state.revision < MAX_WORLD_REVISION, 'revision exhausted');
  if (command.type === 'RETURN') {
    shape(command, [...stampFields, 'legId', 'reason', 'confirmed'], ['keptIds', 'finalDraftCardId', 'commissionRelicId'], path);
    const { type, campaignId, confirmed, ...claim } = command;
    need(confirmed === true, 'confirmation required');
    return settleReturn(state, claim);
  }
  if (command.type === 'VERB') {
    shape(command, [...stampFields, 'verbId', 'entityId'], ['selection', 'confirmed'], path);
    if (isMinigameVerb(command.verbId)) {
      need(!Object.hasOwn(command, 'confirmed') &&
        (isDigCellAction(command.verbId) || !Object.hasOwn(command, 'selection')), 'unexpected minigame command field');
    }
    const archivedStart = replayingJournal && command.verbId === 'mg-start' && command.entityId === DWARVEN_VEIN_DIG &&
      towerMinigameEntry(state) === DWARVEN_VEIN_DIG_V2;
    const result = archivedStart ? allow() : plan(state, command.verbId, command.entityId, command.selection, maxAct);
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
  const fight = playing ? playTowerCard(scene, cardInstanceId, targetId, leg.combatItems, record, playHooks(state)) : endTowerTurn(scene, record);
  fight.inputs = [...scene.inputs, playing ? ['play', cardInstanceId, targetId ?? null] : ['end']];
  if (fight.combat.phase === COMBAT_PHASES.PLAYER && fight.inputs.length < MAX_ERA_INPUTS) {
    return deepFreeze({ ...state, revision: state.revision + 1, activeLeg: { ...leg, scene: fight } });
  }
  const tx = transaction(state);
  tx.next.activeLeg.scene = fight;
  return settleFight(tx, currentNode(state), record);
}

// The native writer stores a replay journal. Economic receipts stay alongside
// the action that created them, so the codec can verify every custody change.
// The caller's act policy is deliberately not part of the command or journal.
export function dispatchTower(state, command, record, { maxAct = 3, replayingJournal = false } = {}) {
  const next = reduceTower(state, command, record, maxAct, replayingJournal);
  // An explicitly undefined optional property is equivalent to omission.
  const canonicalCommand = Object.fromEntries(Object.entries(command).filter(([, value]) => value !== undefined));
  const action = { kind: 'action', revision: next.revision, command: structuredClone(canonicalCommand) };
  return deepFreeze({ ...next, ledgerHead: { ...next.ledgerHead,
    pendingEntries: [...next.ledgerHead.pendingEntries, action] } });
}
export const dispatchWorldsV7 = dispatchTower;
export function commitReturn(state, claim, options) {
  shape(claim, ['legId', 'revision', 'reason'], ['keptIds', 'finalDraftCardId', 'commissionRelicId'], path);
  return dispatchTower(state, { ...claim, type: 'RETURN', campaignId: state.campaignId, confirmed: true }, undefined, options);
}
