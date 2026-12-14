import { validDigCommand } from './dwarven-vein-dig.js';
import { FORGE_OVERHEAT } from './forge-overheat.js';
import { cupPairForGameId, G2c, isCupGameId, isCupPrintingId, resolveCupVersion } from './cup-version.js';
import { validCupCommand } from './pantheon-cup-duel.js';
import { CUP_TRICKS, cupPrize } from './kiln-cup-duel.js';
import { classifyCard } from './job-policy.js';
import { composePacks, customRngForFloor, CUSTOM_DEAL_RULES, dealFloorFromPacks, resolveFloorCard } from './floor-pack-deal.js';
import { endLabTurn, inspectLabPlay, playLabCard, previewLabEndTurn, previewLabPlay, startLabCombat } from './lab-combat.js';
import { labExtraCards, labOpeningSamples, makeLabDraft, makeLabShop, normalizeLab } from './lab-run-policy.js';
import { allowsMinigameAction, isMinigameVerb, MINIGAMES, minigameArity, minigameRng, openMinigame, playMinigame } from './minigames.js';
import { addCard, attackPlan, eraUpgrade, eventPlan, legalEraSelection } from './pack-event-plan.js';
import { dealSandbox, instantPlaytestPrinting, normalizeSandboxPool, sandboxPoolFromPreset, sandboxRng,
  isSandboxDealSchema, SANDBOX_DEAL_RULES, SANDBOX_DEAL_RULES_V2, SANDBOX_SCHEMA, SANDBOX_SCHEMA_V2 } from './sandbox-deal.js';
import { sandboxEventContext, sandboxQuotes } from './sandbox-events.js';
import { sandboxCardPools, sandboxCombatOptions, sandboxDraft, sandboxLabEncounter, sandboxShopCards, sandboxSkill, sandboxUpgrade } from './sandbox-policy.js';
import { endTowerTurn, inspectTowerPlay, playTowerCard, previewTowerEndTurn, previewTowerPlay, startTowerCombat } from './tower-combat.js';
import { ENCOUNTER_CATALOG_VERSION, encounterRewardProfile, resolveEncounterPrinting } from '../worlds/encounter-catalog.js';
import { DEFAULT_ENCOUNTER_PRESET_ID } from '../worlds/encounter-presets.js';
import { array, check, COMBAT_PHASES, deepFreeze, id, shape } from './types.js';
import { carriedEraHP, endEraTurn, inspectEraPlay, playEraCard, previewEraPlay, startEraCombat } from './world-era-combat.js';
import { floorSkill, purgeFloorBoundCards, quoteEndpoint, validCampaignId, validWorldSeed } from './world-expedition.js';
import { countEraCurses, ordinaryEraRelic, ORDINARY_ERA_RELICS } from '../worlds/era-items.js';
import { DRAFT_WEIGHTS, ERA_PACKS, ERA_PRICES, ERA_ROW_FIXTURES, LOCAL_FACTIONS, MAX_ERA_INPUTS, STARTING_GOLD, TIERS, VICTORY_GOLD } from '../worlds/era-rules.js';
import { EXPEDITION_LORE, EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { floorCardPack, FLOOR_PACK_VERSION } from '../worlds/floor-card-packs.js';
import { getHeroClass } from '../worlds/heroes.js';
import { CUSTOM_LAB_RULES, CUSTOM_LAB_SCHEMA, LAB_CATALOG_VERSION, labCard } from '../worlds/lab-catalog.js';
import { getTravelerJob, TRAVELER_JOBS, TRAVELER_JOB_CATALOG } from '../worlds/traveler-jobs.js';

export const CUSTOM_SCHEMA = 'custom/1';
export const SANDBOX_MIX_SCHEMA = 'custom/4';
export const SANDBOX_MIX_RULES = 'sandbox-job-mix/1';
export const SANDBOX_MIX_SCHEMA_V2 = 'custom/6';
export const SANDBOX_MIX_RULES_V2 = 'sandbox-job-mix/2';
export const isMix = state => state?.schema === SANDBOX_MIX_SCHEMA || state?.schema === SANDBOX_MIX_SCHEMA_V2;
export const isSandboxRun = state => isSandboxDealSchema(state?.schema) || isMix(state);
export const isSandboxV2 = state => state?.schema === SANDBOX_SCHEMA_V2 || state?.schema === SANDBOX_MIX_SCHEMA_V2;
const v2Requested = config => isSandboxV2(config) || Object.hasOwn(config, 'cupGameId') ||
  config.rules === SANDBOX_DEAL_RULES_V2 || config.rules === SANDBOX_MIX_RULES_V2;
const mixRequested = config => isMix(config) || config.rules === SANDBOX_MIX_RULES ||
  Object.hasOwn(config, 'loot') || Object.hasOwn(config, 'jobCatalog');
export const MAX_CUSTOM_COMMANDS = 8320;
const path = 'custom run';
const need = (ok, reason) => check(ok, path, reason);
const deny = reasonKey => ({ allowed: false, reasonKey, command: null });

// Reducer states are immutable capabilities. Keep the private deal and a
// persistent journal off the projection; a transition shares its prefix.
const origins = new WeakMap();
function publish(state, floor, tail = null) {
  origins.set(state, { floor, tail });
  return deepFreeze(state);
}
export const isCustomRun = state => origins.has(state);
export function customCommands(state) {
  need(isCustomRun(state), 'expected a Custom reducer state');
  const commands = new Array(state.revision);
  let tail = origins.get(state).tail;
  for (let i = commands.length - 1; i >= 0; i--, tail = tail.prev) commands[i] = tail.op;
  return commands;
}

function dataFields(record) {
  if (!record || typeof record !== 'object') return;
  const list = Array.isArray(record);
  if (list) need(Object.getPrototypeOf(record) === Array.prototype, 'invalid array prototype');
  for (const key of Reflect.ownKeys(record)) {
    if (list && key === 'length') continue;
    const field = Object.getOwnPropertyDescriptor(record, key);
    need(field.enumerable && Object.hasOwn(field, 'value'), 'expected enumerable data fields');
  }
}

const cardDefs = new Map(Object.values(ERA_PACKS).flatMap(pack => pack.cards.map(card => [card.id, card])));
export function createCustomRun(config = {}, options) {
  dataFields(config);
  if (isSandboxRun(config) || v2Requested(config) || mixRequested(config) || config.pool !== undefined) {
    return createSandboxRun(config, options);
  }
  let { runId = 'custom', heroId = 'warrior', seed = 0, packIds = ['f21-3'], lab: labConfig } = config;
  const hero = getHeroClass(heroId);
  need(hero && validCampaignId(runId) && validWorldSeed(seed), 'invalid hero, run identity or seed');
  if (Object.is(seed, -0)) seed = 0;
  const lab = normalizeLab(labConfig);
  const composed = composePacks(packIds);
  const rng = customRngForFloor(seed, composed.packIds);
  const deal = dealFloorFromPacks(composed, rng, CUSTOM_DEAL_RULES);
  const boss = deal.internal.rows.at(-1)[0].card;
  const worlds = [...new Set(composed.packIds.map(pack => floorCardPack(pack).world))];
  const floor = { composed, rng, deal, boss,
    boundCards: worlds.flatMap(world => EXPEDITION_WORLDS[world].boundSkills.map(skill => skill.card)),
    cardPools: [hero.classCards, composed.rewardPool.worldCardIds.map(id => cardDefs.get(id))],
    relics: composed.rewardPool.ordinaryRelicIds.map(ordinaryEraRelic),
  };
  const state = { schema: CUSTOM_SCHEMA, rules: CUSTOM_DEAL_RULES, catalog: FLOOR_PACK_VERSION, runId, heroId, seed,
    packIds: composed.packIds, revision: 0, hp: hero.maxHp, maxHP: hero.maxHp, gold: STARTING_GOLD,
    deck: structuredClone(hero.starterDeck), nextCardId: hero.starterDeck.length + 1, items: [], route: [],
    scene: { kind: 'map', r: 1 } };
  if (lab) {
    Object.assign(state, { schema: CUSTOM_LAB_SCHEMA, rules: CUSTOM_LAB_RULES, labCatalog: LAB_CATALOG_VERSION, lab, fightCount: 0 });
    floor.extraCards = labExtraCards(lab.mechanicIds);
    floor.sampleIds = [];
    if (lab.openingSamples) for (const cardId of labOpeningSamples(lab.mechanicIds)) {
      addCard(state, cardId);
      floor.sampleIds.push(state.deck.at(-1).id);
    }
  }
  return publish(state, floor);
}

export function normalizeSandboxLoot(loot) {
  shape(loot, ['jobIds', 'includeLocal'], [], path);
  const { jobIds, includeLocal } = loot;
  exactArray(jobIds, 1, TRAVELER_JOBS.length);
  need(jobIds.every((id, i) => getTravelerJob(id) && (i === 0 || jobIds[i - 1] < id)),
    'invalid or noncanonical loot.jobIds');
  need(typeof includeLocal === 'boolean', 'expected boolean loot.includeLocal');
  return { jobIds: [...jobIds], includeLocal };
}

export const sandboxJobCards = loot => loot.jobIds.flatMap(id => getTravelerJob(id).jobCards);
const mixLootPool = (loot, locals, labCards = []) => [...new Map([
  ...sandboxJobCards(loot), ...(loot.includeLocal ? locals.filter(def => {
    const info = classifyCard(def);
    return info?.role === 'ordinary' && info.category.startsWith('world:');
  }) : []), ...labCards,
].map(def => [def.id, def])).values()];

function sandboxCup({ schema, rules, cupGameId = null }, sourceId, opening = null) {
  return resolveCupVersion({ host: 'sandbox', rules: { schema, rules, cupGameId }, sourceId, opening });
}

export function createSandboxRun(config = {}, { instantPlaytest = false } = {}) {
  dataFields(config);
  const v2 = v2Requested(config);
  const mix = mixRequested(config);
  if (v2 || mix) {
    shape(config, ['schema', 'rules', ...(v2 ? ['cupGameId'] : []), ...(mix ? ['jobCatalog', 'loot'] : [])],
      ['catalog', 'labCatalog', 'runId', 'heroId', 'seed', 'pool', 'lab'], path);
    need(mix === isMix(config), 'invalid sandbox mix identity');
    if (Object.hasOwn(config, 'catalog')) need(config.catalog === ENCOUNTER_CATALOG_VERSION, 'unknown encounter catalog');
    if (mix) need(config.jobCatalog === TRAVELER_JOB_CATALOG, 'unknown job catalog');
  }
  const { schema = SANDBOX_SCHEMA, rules = SANDBOX_DEAL_RULES } = config;
  need(v2 === isSandboxV2(config), 'invalid sandbox version');
  if (v2) {
    dataFields(config.pool);
    for (const ids of Object.values(config.pool ?? {})) dataFields(ids);
    dataFields(config.loot);
    dataFields(config.loot?.jobIds);
    dataFields(config.lab);
    dataFields(config.lab?.mechanicIds);
  }
  const loot = mix ? normalizeSandboxLoot(config.loot) : null;
  const { runId = 'custom', heroId = 'warrior', seed: inputSeed = 0,
    pool = sandboxPoolFromPreset(DEFAULT_ENCOUNTER_PRESET_ID), lab: labConfig = null } = config;
  let seed = inputSeed;
  const hero = mix ? getTravelerJob(heroId) : getHeroClass(heroId);
  need(hero && validCampaignId(runId) && validWorldSeed(seed), 'invalid hero, run identity or seed');
  if (Object.is(seed, -0)) seed = 0;
  const lab = labConfig === null ? null : normalizeLab(labConfig);
  const deal = instantPlaytest ? { pool: normalizeSandboxPool(pool, { instantPlaytest: true }) } : dealSandbox(pool, seed);
  const instant = instantPlaytest ? instantPlaytestPrinting(deal.pool) : null;
  // Legacy pools may contain an incompatible ticket. Keep them readable and gate the actual door.
  if (v2) {
    const cups = deal.pool.event.filter(isCupPrintingId);
    need(cups.length <= 1, 'multiple cup versions');
    sandboxCup(config, cups[0] ?? null);
  } else sandboxCup({ schema, rules }, null);
  if ((mix || v2) && Object.hasOwn(config, 'labCatalog')) {
    need(config.labCatalog === (lab ? LAB_CATALOG_VERSION : null), 'invalid sandbox Lab catalog');
  }
  const cardPools = sandboxCardPools(deal.pool, heroId);
  const floor = { deal, boss: deal.boss, rng: sandboxRng(seed), cardPools, relics: cardPools.relics };
  const deck = mix ? hero.starterDeck.map((cardId, i) => ({ id: `card-${i + 1}`, cardId, upgraded: false })) : structuredClone(hero.starterDeck);
  const state = { schema, rules, catalog: ENCOUNTER_CATALOG_VERSION,
    labCatalog: lab ? LAB_CATALOG_VERSION : null, runId, heroId, seed, pool: deal.pool, lab,
    ...(v2 && mix && { jobCatalog: TRAVELER_JOB_CATALOG, loot }), ...(v2 && { cupGameId: config.cupGameId }),
    revision: 0, hp: hero.maxHp, maxHP: hero.maxHp, gold: STARTING_GOLD, deck,
    nextCardId: hero.starterDeck.length + 1, items: [], route: [], scene: { kind: 'map', r: 1 } };
  if (lab) {
    state.fightCount = 0;
    floor.extraCards = labExtraCards(lab.mechanicIds);
    floor.sampleIds = [];
    if (lab.openingSamples) for (const cardId of labOpeningSamples(lab.mechanicIds)) {
      addCard(state, cardId);
      floor.sampleIds.push(state.deck.at(-1).id);
    }
  }
  if (loot) {
    // Existing projection digests include the insertion order after fightCount.
    if (!v2) Object.assign(state, { jobCatalog: TRAVELER_JOB_CATALOG, loot });
    floor.lootCards = mixLootPool(loot, cardPools.cards, floor.extraCards);
    // Lookup is broader than loot eligibility; all selected encounter cards
    // remain usable (e.g. after an explicit event grant with includeLocal off).
    cardPools.cards = [...cardPools.cards, ...sandboxJobCards(loot)];
  }
  if (instant) state.scene = openSandboxMinigame(state, instant, 1, 0);
  return publish(state, floor);
}

const isSandbox = isSandboxRun;
const floorOf = state => origins.get(state).floor;
const resolveCard = (state, card) => isSandbox(state) ? resolveEncounterPrinting(card) : resolveFloorCard(card);
const eraKernel = { inspect: inspectEraPlay, preview: previewEraPlay, start: startEraCombat, play: playEraCard, end: endEraTurn };
const towerKernel = { inspect: inspectTowerPlay, preview: previewTowerPlay, start: startTowerCombat, play: playTowerCard, end: endTowerTurn };
const labKernel = { inspect: inspectLabPlay, preview: previewLabPlay, start: startLabCombat, play: playLabCard, end: endLabTurn };
const combatKernel = state => state.lab ? labKernel : isSandbox(state) ? towerKernel : eraKernel;
export const isInstantPlaytest = state => isSandbox(state) && Boolean(instantPlaytestPrinting(state.pool));
export const customMap = state => floorOf(state).deal.playerVisible ?? null;
export const customReachable = state => state.scene.kind === 'map' ? customMap(state).rows[state.scene.r - 1] : [];
export const currentCustomNode = state => {
  const { r, col } = state.scene;
  return col == null || isInstantPlaytest(state) ? null : floorOf(state).deal.internal.rows[r - 1][col];
};
export const currentCustomEvent = state => state.scene.kind === 'event' ? resolveCard(state, currentCustomNode(state).card) : null;
export const customStock = state => state.scene.kind === 'shop' ? state.scene.stock : [];
export const customDraft = state => state.scene.kind === 'reward' ? state.scene.draft : [];
export const customCache = state => state.scene.kind === 'reward' ? state.scene.cache : [];

export const customQuotes = state => quotesFor(state, floorOf(state));
function quotesFor(state, { boss, deal }) {
  if (isInstantPlaytest(state)) return null;
  if (isSandbox(state)) return sandboxQuotes(state, deal);
  const { delivery } = deal;
  const aid = state.deck.reduce((sum, instance) => {
    const skill = floorSkill(instance.cardId);
    return sum + (skill ? (skill.aid === 'order' ? 1 : -1) : 0);
  }, 0);
  const def = EXPEDITION_WORLDS[boss.sourceWorld];
  const duel = { ...quoteEndpoint(def, 'order', aid), championId: def.endpoint.targets[0].id,
    hp: resolveFloorCard(boss, { aid }).enemies[0].maxHp };
  const deliver = { ...quoteEndpoint(def, 'chaos', aid), price: delivery.price };
  return { aid, duel, deliver, sourceWorld: boss.sourceWorld };
}

const arity = { ...minigameArity, node: 3, play: 3, end: 1, attack: 2, choice: 4, cache: 2, draft: 2, buy: 2, rest: 2, pass: 1, deliver: 1, abandon: 1 };
function exactArray(value, min, max) {
  array(value, path, min, max);
  need(Reflect.ownKeys(value).length === value.length + 1, 'unexpected array field');
}
function boundIdentifier(value) {
  need(typeof value === 'string' && value.length <= 128, 'invalid ID length');
  id(value, path);
}
const nullableId = value => { if (value !== null) boundIdentifier(value); };
export function validateCustomOp(op) {
  exactArray(op, 1, 4);
  dataFields(op);
  const [verb, first, target, selection] = op;
  need(typeof verb === 'string' && Object.hasOwn(arity, verb) && arity[verb] === op.length, 'invalid command or arity');
  switch (verb) {
    case 'node':
      need(Number.isInteger(first) && first >= 1 && first <= 11 && (target === 0 || target === 1), 'invalid node coordinates');
      break;
    case 'play': case 'choice':
      boundIdentifier(first);
      nullableId(target);
      if (verb === 'choice' && selection !== null) {
        need(selection !== undefined && legalEraSelection(selection), 'invalid selection');
        for (const value of Object.values(selection)) {
          if (Array.isArray(value)) { exactArray(value, 1, 2); value.forEach(boundIdentifier); }
          else boundIdentifier(value);
        }
      }
      break;
    case 'mg-start': need(typeof first === 'string' && Object.hasOwn(MINIGAMES, first), 'unknown minigame'); break;
    case 'mg-place': case 'mg-survey': case 'mg-blast': case 'mg-discard':
      need(validDigCommand(op), 'invalid mining command'); break;
    case 'mg-cup-reroll': case 'mg-cup-lock': case 'mg-cup-card': case 'mg-cup-take':
      need(validCupCommand(op), 'invalid cup command'); break;
    case 'mg-trick': need(CUP_TRICKS.includes(first), 'invalid trick'); break;
    case 'mg-drink': need(first === 'self' || first === 'keeper', 'invalid drinker'); break;
    case 'mg-claim': case 'buy': case 'attack': boundIdentifier(first); break;
    case 'cache': case 'draft': case 'rest': nullableId(first); break;
  }
}

function weightedCard(pool, used, weights, rng) {
  const buckets = TIERS.map(tier => pool.filter(card => card.rarity === tier && !used.includes(card.id)));
  return rng.pick(rng.pickWeighted(buckets.map((item, i) => ({ item, weight: item.length ? weights[i] : 0 }))));
}

// Mixing changes only the card payout domain, not the encounter deal,
// combat shuffle, relics, gold, or delivery contract.
function mixDraw(floor, count, weights, ...domain) {
  const used = [];
  return Array.from({ length: count }, (_, slot) => {
    const card = weightedCard(floor.lootCards, used, weights, floor.rng(SANDBOX_MIX_RULES, ...domain, slot));
    used.push(card.id);
    return card;
  });
}

function makeDraft(state, node) {
  const floor = floorOf(state);
  if (floor.lootCards) return mixDraw(floor, 3, DRAFT_WEIGHTS[node.type], 'draft', node.r, node.col).map(card => card.id);
  if (isSandbox(state)) return sandboxDraft(state, node, floor);
  const { rng, cardPools, extraCards } = floor;
  if (extraCards) return makeLabDraft(state, node, extraCards);
  const { r, type } = node;
  const ids = [];
  for (const [slot, source] of [0, 1, rng('draft-source', r).nextInt(0, 1)].entries()) {
    ids.push(weightedCard(cardPools[source], ids, DRAFT_WEIGHTS[type], rng('draft', r, slot)).id);
  }
  return ids;
}

const localRelics = (world, faction, tier) => ORDINARY_ERA_RELICS.filter(relic =>
  relic.world === world && relic.faction === faction && relic.rarity === tier);
function makeCache(state, card) {
  const { rng } = floorOf(state);
  if (isSandbox(state)) {
    const { factions, relics } = encounterRewardProfile(card);
    return factions.flatMap(faction => {
      const eligible = relics.filter(relic => relic.faction === faction && relic.rarity === 'common');
      return eligible.length ? [rng('payout', 'cache', faction).pick(eligible).id] : [];
    });
  }
  const world = card.sourceWorld;
  return LOCAL_FACTIONS[world].map(faction => rng('cache', faction).pick(localRelics(world, faction, 'common')).id);
}

function victoryRelic(state, { r, col, type, card }) {
  const { rng } = floorOf(state);
  const profile = isSandbox(state) ? encounterRewardProfile(card) : null;
  const roll = (...domain) => profile ? rng('payout', ...domain) : rng(...domain);
  const { sourceWorld } = card;
  const factions = profile?.factions ?? LOCAL_FACTIONS[sourceWorld];
  const boss = type === 'endpoint';
  const faction = boss ? factions[1] : roll('drop', r, col, 'faction').pick(factions);
  const tier = boss || roll('drop', r, col, 'tier').nextInt(1, 4) === 4 ? 'rare' : 'uncommon';
  for (const rarity of [tier, ...[...TIERS].reverse().filter(other => other !== tier)]) {
    for (const maker of [faction, factions.find(other => other !== faction)]) {
      const stock = profile ? profile.relics.filter(relic => relic.faction === maker && relic.rarity === rarity) : localRelics(sourceWorld, maker, rarity);
      const eligible = stock.filter(relic => !state.items.includes(relic.id));
      if (eligible.length) return roll('drop', r, col, 'relic').pick(eligible).id;
    }
  }
  return null;
}

function makeShop(state) {
  const floor = floorOf(state);
  const { rng, cardPools, deal: { delivery }, relics, extraCards } = floor;
  const roll = (...domain) => isSandbox(state) ? rng('payout', ...domain) : rng(...domain);
  const excluded = new Set(state.items);
  const price = (kind, tier) => ERA_PRICES[kind][TIERS.indexOf(tier)];
  const offer = (slot, { id, rarity: tier }) => ({ slot, kind: 'card', id, tier, price: price('card', tier), sold: false });
  const cards = floor.lootCards ? mixDraw(floor, 2, DRAFT_WEIGHTS.normal, 'shop').map((def, i) => offer(`mix-card-${i + 1}`, def)) :
    isSandbox(state) ? sandboxShopCards(state, floor) : extraCards ? makeLabShop(state, extraCards) : cardPools.map((pool, i) => {
      const slot = i ? 'local-card' : 'class-card';
      return offer(slot, weightedCard(pool, [], DRAFT_WEIGHTS.normal, rng('shop', slot, 'card')));
    });
  return [
    { slot: 'good', kind: 'good', id: delivery.itemId, price: delivery.price, sold: false },
    ...cards,
    ...['relic-a', 'relic-b'].map((slot, i) => {
      const tierRoll = roll('shop', slot, 'tier').nextInt(1, 4);
      const tier = TIERS[i ? (tierRoll <= 3 ? 1 : 2) : (tierRoll <= 2 ? 0 : 1)];
      const eligible = relics.filter(relic => relic.rarity === tier && !excluded.has(relic.id));
      const id = eligible.length ? roll('shop', slot, 'relic').pick(eligible).id : null;
      if (id) excluded.add(id);
      return { slot, kind: 'relic', id, tier, price: id ? price('relic', tier) : null, sold: false };
    }),
  ];
}

export function customSandboxUpgrade(state, id) {
  if (isMix(state)) {
    const info = classifyCard({ id: state.deck.find(card => card.id === id)?.cardId });
    if (info?.role === 'ordinary' && info.category.startsWith('job:')) {
      return sandboxUpgrade({ ...state, heroId: info.category.slice(4) }, id);
    }
  }
  return sandboxUpgrade(state, id);
}

export function customMinigameUpgrades(state) {
  return state.deck.map(card => customSandboxUpgrade(state, card.id)).filter(Boolean)
    .map(({ instance, ...preview }) => preview);
}

const customCupCards = state => isMix(state) ? sandboxJobCards(state.loot) : getHeroClass(state.heroId).classCards;

function currentCup(state) {
  const source = isInstantPlaytest(state) ? state.pool.event[0] : currentCustomNode(state).card.id;
  const opening = state.scene.kind === 'minigame' ? cupPairForGameId(state.scene.gameId) : null;
  return sandboxCup(state, source, opening);
}

export function customCupPrize(state) {
  const { r, col } = state.scene;
  const { gameId, printingId: source } = currentCup(state);
  return cupPrize(customCupCards(state), minigameRng(gameId, { seed: state.seed, source, r, col }, 'reward/class'));
}

function openSandboxMinigame(state, printing, r, col) {
  const context = { seed: state.seed, source: printing.id, r, col };
  if (isCupGameId(printing.gameId)) {
    const { gameId } = sandboxCup(state, printing.id);
    return openMinigame(gameId, { ...context, ...(gameId === G2c && { host: 'sandbox', xpStart: 0 }),
      classCards: customCupCards(state) });
  }
  return openMinigame(printing.gameId, { ...context,
    ...(printing.gameId === FORGE_OVERHEAT && { upgrades: customMinigameUpgrades(state) }) });
}

export function customMinigameEntry(state) {
  if (!isSandbox(state) || state.scene.kind !== 'event') return null;
  const { gameId } = currentCustomNode(state).card;
  if (!isCupGameId(gameId)) return gameId ?? null;
  try {
    return currentCup(state).gameId;
  } catch (error) {
    if (error.message === 'cupVersionConflict') return null;
    throw error;
  }
}

function eventContext(state, node) {
  if (isSandbox(state)) {
    const context = sandboxEventContext(state, node, floorOf(state));
    if (isMix(state)) context.policy.upgrade = customSandboxUpgrade;
    return context;
  }
  const { r, col, card } = node;
  const { sourceWorld, sourceStar, eventId, site, variantKey } = card;
  const floor = floorOf(state);
  const eventRng = (choice, index, purpose) => floor.rng('event', r, col, variantKey, choice, index, purpose);
  return { sourceWorld, sourceStar, eventId, rng: eventRng, peaceful: site === 'peaceful',
    boundId: `bound-custom-${r}-${col}`, quotes: next => quotesFor(next, floor),
    maxHPCap: getHeroClass(state.heroId).maxHp + 18, extraCards: floor.extraCards,
    relicOffers: (next, faction, tier, choice, index) => eventRng(choice, index, 'relic')
      .shuffle(localRelics(sourceWorld, faction, tier)).filter(relic => !next.items.includes(relic.id)),
    endpoint: node.type === 'endpoint' ? aid => resolveFloorCard(card, { aid }) : null,
  };
}

const targetsFor = (state, event) => {
  if (event) return [...event.cast.map(person => ({ ...person, entityKind: 'character' })),
    ...event.fixtures.map(prop => ({ ...prop, entityKind: 'object' }))];
  if (state.scene.kind === 'endpoint') return isSandbox(state) ? floorOf(state).deal.contract.targets :
    EXPEDITION_WORLDS[customQuotes(state).sourceWorld].endpoint.targets;
  const fixture = ERA_ROW_FIXTURES[state.scene.kind];
  return fixture ? [fixture] : [];
};

export function resolveCustomDiscovery(state, verb, targetId) {
  const event = currentCustomEvent(state);
  const target = targetsFor(state, event).find(target => target.id === targetId);
  if (!target || (verb !== 'talk' && verb !== 'observe') || target.entityKind !== (verb === 'talk' ? 'character' : 'object')) {
    return deny('wrongTarget');
  }
  const card = currentCustomNode(state)?.card;
  const world = card?.source?.worldId ?? card?.sourceWorld;
  return { allowed: true, readOnly: true, command: null, lore: target.lore ?? EXPEDITION_LORE[`lore.${world}.${targetId}.contested`] };
}

export function previewCustomPlay(state, instanceId, targetId = null) {
  need(state.scene.kind === 'fight', 'not in a fight');
  return combatKernel(state).preview(state.scene, instanceId, targetId, state.items);
}

export function previewCustomEndTurn(state) {
  need(state.scene.kind === 'fight', 'not in a fight');
  if (state.lab) return previewLabEndTurn(state.scene);
  if (isSandbox(state)) return previewTowerEndTurn(state.scene);
  const { combat } = endEraTurn(state.scene);
  return { playable: true, outcome: combat.phase, hpAfter: combat.player.hp, blockAfter: combat.player.block };
}

const allow = (params = {}) => ({ allowed: true, params });
function plan(state, action) {
  const [verb, first, targetId, selection] = action;
  const { kind, cache, draft, r } = state.scene;
  if (kind === 'result') return deny('runEnded');
  if (state.revision >= MAX_CUSTOM_COMMANDS) return deny('journalLimit');
  if (verb === 'abandon') return allow();
  if (isMinigameVerb(verb) && !isCustomRun(state)) return deny('wrongScene');
  if (verb === 'mg-start') return first === customMinigameEntry(state) ? allow() : deny('wrongScene');
  if (kind === 'minigame' || isMinigameVerb(verb)) {
    if (kind === 'minigame' && isCupGameId(state.scene.gameId)) {
      const { gameId } = currentCup(state);
      if (gameId === G2c && !validCupCommand(action, gameId)) return deny('invalidMinigameAction');
    }
    return allowsMinigameAction(state.scene, action) ? allow() : deny('invalidMinigameAction');
  }
  if (kind === 'fight') {
    if (verb === 'end') return allow();
    if (verb !== 'play') return deny('fightPending');
    const { reason } = combatKernel(state).inspect(state.scene, first, targetId, state.items);
    return reason === null ? allow() : deny(reason);
  }
  if (kind === 'reward') {
    // The face-up cache is settled first; neither operation can be repeated.
    if (cache.length) return verb === 'cache' && (first === null || cache.includes(first)) ? allow({ cache }) : deny('pendingCache');
    return verb === 'draft' && (first === null || draft.includes(first)) ? allow({ draft }) : deny('invalidDraft');
  }
  if (verb === 'node' && kind === 'map' && first === r) {
    const node = floorOf(state).deal.internal.rows[r - 1][targetId];
    return node ? allow({ node }) : deny('unreachableNode');
  }
  if (verb === 'pass' && ['event', 'shop', 'rest'].includes(kind)) return allow();
  const node = currentCustomNode(state);
  const event = currentCustomEvent(state);
  if (verb === 'attack' && (event || kind === 'endpoint')) {
    const attack = attackPlan(state, eventContext(state, node), event, first);
    return attack.allowed ? allow({ attack }) : attack;
  }
  if (verb === 'choice' && event) {
    const choice = event.choices.find(choice => choice.id === first && (choice.target ?? null) === targetId);
    if (!choice) return deny('wrongTarget');
    const target = targetsFor(state, event).find(target => target.id === targetId);
    const bargain = eventPlan(state, eventContext(state, node), choice, target, selection);
    return bargain.allowed ? allow({ bargain }) : bargain;
  }
  if (verb === 'buy' && kind === 'shop') {
    const offer = customStock(state).find(offer => offer.slot === first);
    if (!offer?.id || offer.sold || (offer.kind !== 'card' && state.items.includes(offer.id))) return deny('unavailableStock');
    return state.gold >= offer.price ? allow({ offer }) : deny('notEnoughGold');
  }
  if (verb === 'rest' && kind === 'rest') {
    if (first === null) return allow({ heal: Math.min(state.maxHP - state.hp, Math.ceil(0.30 * state.maxHP)) });
    const upgrade = isSandbox(state) ? customSandboxUpgrade(state, first) : eraUpgrade(state, first, floorOf(state).extraCards);
    return upgrade ? allow({ upgrade }) : deny('invalidUpgrade');
  }
  if (verb === 'deliver' && kind === 'endpoint') {
    const { deliver: quote } = customQuotes(state);
    if (!state.items.includes(quote.itemId)) return { ...deny('missingItem'), params: { quote } };
    return state.gold >= quote.gold ? allow({ quote }) : { ...deny('notEnoughGold'), params: { quote } };
  }
  return deny('wrongScene');
}

// Forecast never returns the private door or a proposed economy. The caller
// admits the exact op against its pinned run revision before publishing it.
export function resolveCustomOp(state, op) {
  validateCustomOp(op);
  const result = plan(state, op);
  if (!result.allowed) return { ...result, command: null };
  const { node, attack, bargain, ...params } = result.params;
  if (node) params.node = customMap(state).rows[node.r - 1][node.col];
  if (attack) {
    const { economy, ...details } = attack;
    params.attack = details;
  }
  if (bargain) params.bargain = { forecast: bargain.forecast, outcomeKey: bargain.outcomeKey };
  if (params.upgrade?.instance) {
    const { instance, ...preview } = params.upgrade;
    params.upgrade = preview;
  }
  return { allowed: true, params, requiresConfirm: op[0] === 'abandon', command: structuredClone(op) };
}

function terminal(next, result) {
  next.deck = isSandbox(next) ? next.deck.filter(card => !sandboxSkill(card.cardId)) : purgeFloorBoundCards(next.deck);
  next.scene = { kind: 'result', result, r: next.scene.r };
}
const advance = next => { next.scene = { kind: 'map', r: next.scene.r + 1 }; };
function settle(state, next, node, fight, record) {
  next.hp = fight.combat.player.hp;
  next.scene = fight;
  if (fight.combat.phase === COMBAT_PHASES.PLAYER) {
    if (fight.inputCount === MAX_ERA_INPUTS) {
      next.hp = carriedEraHP(fight.entryHP, fight.combat);
      terminal(next, 'withdrawn');
      record?.({ operation: 'announcement', key: 'customInputLimitWithdrawal' });
    }
    return;
  }
  const curses = countEraCurses(next.deck, node.id);
  next.deck = curses.deck;
  if (curses.cleared.length) record?.({ operation: 'announcement', key: 'eraCurseCleared', instanceIds: curses.cleared });
  if (fight.combat.phase === COMBAT_PHASES.DEFEAT) return terminal(next, 'defeat');
  next.hp = carriedEraHP(fight.entryHP, fight.combat);
  if (node.type === 'event') {
    // Re-evaluate at terminal custody, after countdowns tick and real HP is known.
    const reward = attackPlan(next, eventContext(state, node), resolveCard(state, node.card), fight.targetId);
    need(reward.allowed, 'invalid victory reward');
    Object.assign(next, reward.economy);
    return advance(next);
  }
  const { r, col, type } = node;
  next.gold += floorOf(state).rng('payout', r, col).nextInt(...VICTORY_GOLD[type]);
  const relic = type === 'normal' ? null : victoryRelic(state, node);
  if (relic) next.items = [...next.items, relic];
  next.scene = { kind: 'reward', r, col, draft: makeDraft(state, node), cache: r === 1 ? makeCache(state, node.card) : [] };
}

function beginFight(state, next, node, encounter, record, targetId = null, assistDef = null) {
  const floor = floorOf(state);
  const { rng, boundCards, sampleIds } = floor;
  const sandbox = isSandbox(state);
  const activeEncounter = sandbox && state.lab ? sandboxLabEncounter(encounter) : encounter;
  const combatState = isMix(state) ? { ...state, jobId: state.heroId } : state;
  const { visit, inputs, ...fight } = combatKernel(state).start(combatState, node, activeEncounter, {
    targetId, assistDef, ...(sandbox ? sandboxCombatOptions(state, floor) : { boundCards }),
    startRng: rng('combat', node.r, node.col, targetId), ...(state.lab && { sampleIds }),
  }, record);
  if (state.lab) next.fightCount++;
  settle(state, next, node, { ...fight, col: node.col, targetId, inputCount: 0 }, record);
}

function commitMinigame(state, next, action) {
  const { scene, plan } = playMinigame(state.scene, action, { upgrade: id => customSandboxUpgrade(state, id) });
  if (scene) { next.scene = scene; return; }
  if (plan.effects.length) {
    const policy = { upgrade: customSandboxUpgrade };
    if (plan.offeredCardId) policy.classCards = customCupCards(state);
    const bargain = eventPlan(state, { policy, offeredCardId: plan.offeredCardId },
      { id: plan.receipt.gameId, effects: plan.effects }, null, plan.selection);
    need(bargain.allowed, bargain.reasonKey);
    Object.assign(next, bargain.economy);
  }
  if (isInstantPlaytest(state)) terminal(next, 'minigame');
  else advance(next);
  next.minigameReceipt = plan.receipt;
}

function commit(state, next, action, params, record) {
  const [verb, first, targetId] = action;
  const { scene } = state;
  if (verb === 'mg-start') {
    next.scene = openSandboxMinigame(state, currentCustomNode(state).card, scene.r, scene.col);
    return;
  }
  if (isMinigameVerb(verb)) return commitMinigame(state, next, action);
  if (verb === 'abandon' && isInstantPlaytest(state)) return commitMinigame(state, next, ['mg-forfeit']);
  switch (verb) {
    case 'node': {
      const { node } = params;
      const { r, col, type, card } = node;
      next.route = [...state.route, node.id];
      if (type === 'normal' || type === 'elite') return beginFight(state, next, node, resolveCard(state, card), record);
      if (type === 'move') return advance(next);
      next.scene = { kind: type, r, col, ...(type === 'shop' && { stock: makeShop(state) }) };
      break;
    }
    case 'attack': {
      const { encounter, assistDef } = params.attack;
      return beginFight(state, next, currentCustomNode(state), encounter, record, first, assistDef);
    }
    case 'play': case 'end': {
      const kernel = combatKernel(state);
      const fight = verb === 'play' ? kernel.play(scene, first, targetId, state.items, record) : kernel.end(scene, record);
      fight.inputCount++;
      return settle(state, next, currentCustomNode(state), fight, record);
    }
    case 'cache':
      if (first !== null) next.items = [...state.items, first];
      next.scene = { ...scene, cache: [] };
      break;
    case 'draft':
      if (first !== null) { next.deck = [...state.deck]; addCard(next, first); }
      return scene.r === 11 ? terminal(next, 'victory-duel') : advance(next);
    case 'buy': {
      const { offer } = params;
      if (offer.kind === 'card') { next.deck = [...state.deck]; addCard(next, offer.id); }
      else next.items = [...state.items, offer.id];
      next.gold -= offer.price;
      next.scene = { ...scene, stock: scene.stock.map(entry => entry === offer ? { ...entry, sold: true } : entry) };
      break;
    }
    case 'choice':
      Object.assign(next, params.bargain.economy);
      return advance(next);
    case 'rest':
      if (params.upgrade) next.deck = state.deck.map(card => card.id === first ? params.upgrade.instance ?? { ...card, upgraded: true } : card);
      else next.hp += params.heal;
      return advance(next);
    case 'pass': return advance(next);
    case 'deliver':
      next.gold -= params.quote.gold;
      next.items = state.items.filter(id => id !== params.quote.itemId);
      return terminal(next, 'victory-deliver');
    case 'abandon': return terminal(next, 'abandoned');
  }
}

// The explicit abandon op is the confirmed action, not a prompt or suspend.
export function dispatchCustom(state, op, record) {
  const origin = origins.get(state);
  need(origin, 'expected a Custom reducer state');
  validateCustomOp(op);
  const command = structuredClone(op);
  if (command[0] === 'node' && command[2] === 0) command[2] = 0; // Normalize signed zero on the wire.
  deepFreeze(command);
  const result = plan(state, command);
  need(result.allowed, result.reasonKey);
  const next = { ...state, revision: state.revision + 1 };
  delete next.minigameReceipt;
  commit(state, next, command, result.params, record);
  return publish(next, origin.floor, { op: command, prev: origin.tail });
}

// Rebuild from identity only. Instant playtest is encoded by the pool, never by a journal op.
export function renewCustomRun(state, { runId = state.runId, seed = state.seed } = {}) {
  need(isCustomRun(state), 'expected a Custom reducer state');
  const { schema, rules, heroId, pool, packIds, lab, jobCatalog, loot, cupGameId } = state;
  const initial = { runId, heroId, seed, lab, ...(pool ? { schema, rules, pool } : { packIds }),
    ...(isMix(state) && { jobCatalog, loot }), ...(isSandboxV2(state) && { cupGameId }) };
  return createCustomRun(initial, { instantPlaytest: isInstantPlaytest(state) });
}

// Statistics are a projection of the journal, not a field in the run/save.
export function summarizeLabRun(state) {
  need(isCustomRun(state) && state.lab, 'expected a Card Lab run');
  const { seed, packIds, pool, lab, scene, loot } = state;
  const cardStats = {};
  const stat = cardId => cardStats[cardId] ??= { plays: 0, triggers: {} };
  const record = fact => {
    if (fact.operation !== 'lab-trigger') return;
    const { cardId, trigger, amount } = fact;
    const { triggers } = stat(cardId);
    triggers[trigger] = (triggers[trigger] ?? 0) + amount;
  };
  let replay = renewCustomRun(state);
  for (const command of customCommands(state)) {
    if (command[0] === 'play') {
      const { cardId } = replay.scene.combat.hand.find(card => card.id === command[1]);
      if (labCard(cardId)) stat(cardId).plays++;
    }
    replay = dispatchCustom(replay, command, record);
  }
  return deepFreeze({ seed, ...(pool ? { pool } : { packIds }), ...(loot ? { loot } : {}), ...lab, outcome: scene.result ?? 'in-progress', rowReached: scene.r, cardStats });
}

export function formatLabSummary(summary, locale = 'en') {
  const zh = locale === 'zh-CN' || locale === 'zh';
  const labels = zh ? ['种子', '楼层包', '机制包', '首手试牌', '诅咒压力', '结果', '抵达行', '打出'] :
    ['Seed', 'Floor packs', 'Mechanics', 'Opening samples', 'Curse stress', 'Outcome', 'Row reached', 'Plays'];
  if (summary.pool) labels[1] = zh ? '遭遇池' : 'Encounter pool';
  const { seed, packIds, pool, mechanicIds, openingSamples, curseStress, outcome, rowReached, cardStats } = summary;
  const toggle = on => zh ? (on ? '开' : '关') : (on ? 'On' : 'Off');
  const values = [seed, (packIds ?? Object.values(pool).flat()).join(', '), mechanicIds.join(', '), toggle(openingSamples), toggle(curseStress), outcome, rowReached];
  const mix = summary.loot && [
    `${zh ? '混池职业' : 'Jobs in the loot pool'}: ${summary.loot.jobIds.map(id => getTravelerJob(id).name[zh ? 'zh-CN' : 'en']).join(' / ')}`,
    `${zh ? '包含本地/世界卡' : 'Include local/world cards'}: ${toggle(summary.loot.includeLocal)}`,
  ];
  return [...values.map((value, i) => `${labels[i]}: ${value}`), ...(mix || []),
    ...Object.entries(cardStats).map(([id, { plays, triggers }]) =>
      `${labCard(id).names[zh ? 'zh-CN' : 'en']} — ${labels[7]}: ${plays}${Object.entries(triggers).map(([key, value]) => `; ${key}: ${value}`).join('')}`),
  ].join('\n');
}
