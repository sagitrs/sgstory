import { minigamePrinting } from './minigame-printings.js';
import { array, check, deepFreeze, integer, member, sameData, shape, STATUS_IDS, string, unique, validateEffects } from '../engine/types.js';
import { assertEraData } from '../engine/world-era-events.js';
import { CURSE_CARDS, STATUS_CARDS } from './affliction-cards.js';
import { HUNGOVER } from './climb-afflictions.js';
import { validateEraFactionCoverage } from './era-factions.js';
import { BLUEPRINT, BOX, CLASP, ordinaryEraRelic, RING } from './era-items.js';
import { LOCAL_FACTIONS, TIERS } from './era-rules.js';
import { EXPEDITION_WORLDS } from './expedition-defs.js';
import { FLOOR_CARD_LISTS, FLOOR_CARD_PACKS, floorCardPack, resolvePackCard } from './floor-card-packs.js';
import { ACT2_BOUND_SKILLS, ACT2_FACTIONS, ACT2_FLOORS, ACT2_RELICS } from './tower-act2.js';
import { ACT3_BOUND_SKILLS, ACT3_FACTIONS, ACT3_FLOORS, ACT3_RELICS } from './tower-act3.js';
import { towerCardDefinition, towerEncounter, towerLocalCards, towerRelicAdditions, TOWER_ROUTES } from './tower-catalog.js';
import { TOWER_CURSES, TOWER_STATUSES } from './tower-keywords.js';

export const ENCOUNTER_CATALOG_VERSION = 'encounter-catalog/1';
export const ENCOUNTER_KINDS = Object.freeze(['normal', 'elite', 'event', 'boss']);
const path = 'encounter catalog';
const need = (ok, message) => check(ok, path, message);
const title = (en, zh) => ({ en, 'zh-CN': zh });
const original = FLOOR_CARD_PACKS.filter(pack => pack.customSelectable);
const authored = [...ACT2_FLOORS, ...ACT3_FLOORS];
const kilnRoutes = Object.values(TOWER_ROUTES).filter(route => route.world === 'kiln' && original.some(pack => pack.id === route.sourcePackId));
const worlds = {
  ...Object.fromEntries(Object.entries(EXPEDITION_WORLDS).map(([id, def]) => [id, { boundSkills: def.boundSkills, factions: Object.fromEntries(LOCAL_FACTIONS[id].map(faction => [faction, {}])) }])),
  act2: { boundSkills: ACT2_BOUND_SKILLS, factions: ACT2_FACTIONS },
  act3: { boundSkills: ACT3_BOUND_SKILLS, factions: ACT3_FACTIONS },
};
const eraZh = {
  'slag-runner-patrol': '炉渣巡逻队', 'twin-clinkers': '双炉渣怪', 'valve-keeper-post': '阀门岗哨',
  'furnace-warden-fight': '熔炉守卫', 'piston-colossus-fight': '活塞巨像', 'mire-leech-nest': '沼蛭巢穴',
  'glasswing-pair': '双玻璃翼', 'prism-toad-patrol': '棱蟾巡游', 'alchemist-construct-fight': '炼金构装体',
  'sovereign-of-shards-fight': '碎镜之主',
};

const printings = [], definitions = {}, rewardProfiles = {}, endpointProfiles = {};
const source = (sourcePackId, worldId, star = null, routeId = null, depthId = null) =>
  ({ sourcePackId, routeId, depthId, worldId, star });
const label = (def, suffix) => {
  const base = def.title ?? title(def.name, def.nameZh ?? eraZh[def.id]);
  return suffix ? title(`${base.en} · ${suffix.en}`, `${base['zh-CN']} · ${suffix['zh-CN']}`) : base;
};
function register({ id, faceId, kind, source, definition, variant, site, reward, endpoint, suffix }) {
  need(!Object.hasOwn(definitions, id), `duplicate printing ${id}`);
  definitions[id] = definition;
  if (endpoint) endpointProfiles[id] = endpoint;
  const art = definition.enemies?.[0].art ?? definition.cast?.find(person => person.art)?.art;
  printings.push({ id, faceId, kind, source, title: label(definition, suffix),
    ...(art ? { artRef: art } : { iconRef: './assets/icon.svg' }),
    resolverKey: kind === 'event' ? 'event' : endpoint ? 'duel' : 'combat', definitionRef: id,
    variant, site, rewardProfileId: reward, endpointProfileId: endpoint ? id : null });
}
function reward(id, worldId, cards, relics, factions, eventPolicy) {
  rewardProfiles[id] = { worldId, cardIds: cards, relics, factions, eventPolicy };
}
function contract(def, encounter, itemId, price) {
  need(def.order.kind === 'duel' && def.chaos.kind === 'deliver' && def.chaos.itemId === itemId, 'invalid endpoint services');
  return { targets: def.targets, formation: encounter, hp: encounter.enemies[0].maxHp, itemId, price, tribute: def.chaos.base,
    hpStep: def.order.step, tributeStep: def.chaos.step };
}

for (const pack of original) {
  const { id, world, star, rewardPool } = pack;
  reward(world, world, rewardPool.worldCardIds, rewardPool.ordinaryRelicIds.map(ordinaryEraRelic), rewardPool.factions, 'era');
  for (const [list, kind] of Object.entries(FLOOR_CARD_LISTS)) for (const card of pack[list]) {
    const definition = resolvePackCard(pack, card);
    register({ id: `era/${card.sourceId}`, faceId: `era/${card.variantKey}`, kind,
      source: source(id, world, star), definition, variant: 'original', site: card.site ?? 'contested', reward: world,
      endpoint: kind === 'boss' ? contract(EXPEDITION_WORLDS[world].endpoint, definition, rewardPool.delivery.itemId, rewardPool.delivery.price) : null,
      suffix: world === 'marsh' ? title('Original · Glass Marsh Bypass', '原版 · 玻璃沼泽旁路') : title('Original', '原版'),
    });
  }
}

for (const route of kilnRoutes) {
  const { sourcePackId, world, star, routeId, depthId } = route;
  const pack = floorCardPack(sourcePackId);
  const profile = depthId;
  const { rewardPool } = pack;
  reward(profile, world, towerLocalCards(world, depthId).map(card => card.id),
    [...rewardPool.ordinaryRelicIds.map(ordinaryEraRelic), ...towerRelicAdditions(world, depthId)], rewardPool.factions, 'era');
  for (const [list, kind] of Object.entries(FLOOR_CARD_LISTS)) for (const card of pack[list]) {
    const base = resolvePackCard(pack, card);
    // Transform each combat profile once, after the original star scaling.
    const definition = kind === 'event' ? { ...base, cast: base.cast.map(person => person.combatProfile ?
      { ...person, combatProfile: towerEncounter({ enemies: [person.combatProfile] }, depthId).enemies[0] } : person),
    } : towerEncounter(base, depthId);
    if (sameData(base, definition)) continue;
    register({ id: `tower/${routeId}/${kind}/${card.baseId ?? card.eventId}/depth`,
      faceId: `depth/${depthId}/${card.variantKey}`, kind, source: source(sourcePackId, world, star, routeId, depthId),
      definition, variant: 'depth', site: card.site ?? 'contested', reward: profile,
      endpoint: kind === 'boss' ? contract(EXPEDITION_WORLDS[world].endpoint, definition, rewardPool.delivery.itemId, rewardPool.delivery.price) : null,
      suffix: title('Tower', '塔内'),
    });
  }
}

const lateRelics = [...ACT2_RELICS, ...ACT3_RELICS];
for (const pack of authored) {
  const { sourcePackId, world, routeId, depthId, fights, events, cardIds, freight, endpoint } = pack;
  reward(sourcePackId, world, cardIds, lateRelics.filter(relic => relic.world === world), Object.keys(worlds[world].factions), 'authored');
  const add = (kind, definition, variant, suffix) => {
    const id = `tower/${sourcePackId}/${kind}/${definition.id}/${variant}`;
    register({ id, faceId: id, kind, source: source(sourcePackId, world, null, routeId, depthId), definition, variant,
      site: 'contested', reward: sourcePackId, endpoint: kind === 'boss' ? contract(endpoint, definition, freight.id, freight.price) : null, suffix });
  };
  for (const [kind, entries] of Object.entries({ normal: fights.normal, elite: [fights.elite], event: events, boss: [fights.boss] })) {
    for (const base of entries) {
      add(kind, base, 'base');
      if (kind === 'normal' || kind === 'elite') add(kind, { ...base, enemies: base.enemies.map(enemy => ({
        ...enemy, intents: [fights.repeatIntent, ...enemy.intents],
      })) }, 'reprise', title('Reprise', '再遇'));
    }
  }
}

const bilingual = value => {
  shape(value, ['en', 'zh-CN'], [], path);
  string(value.en, path);
  string(value['zh-CN'], path);
};
// The browser kernel has no filesystem access. Pin art to authored asset
// references; the full catalog test additionally checks the shipped files.
const knownArt = new Set();
const collectArt = value => {
  if (typeof value === 'string' && value.startsWith('./assets/art/')) knownArt.add(value);
  else if (value && typeof value === 'object') Object.values(value).forEach(collectArt);
};
collectArt([definitions, rewardProfiles, endpointProfiles, worlds]);
for (const { cardIds } of Object.values(rewardProfiles)) for (const id of cardIds) collectArt(towerCardDefinition(id, 'warrior'));
const art = ref => need(knownArt.has(ref) && /^\.\/assets\/art\/(enemies|worlds|cards|relics)\/[a-z0-9-]+\.webp$/.test(ref), 'invalid art reference');
const injectionIds = new Set([...CURSE_CARDS, ...STATUS_CARDS, ...TOWER_CURSES].map(card => card.id));
function validateFight(enemies, summons = [], profile) {
  array(enemies, path, 1, 3);
  array(summons, path, 0, 3);
  unique(summons.map(enemy => enemy.id), path);
  if (profile.eventPolicy === 'era') validateEraFactionCoverage([{ enemies, summons }]);
  for (const enemy of [...enemies, ...summons]) {
    string(enemy.name, path);
    integer(enemy.maxHp, path, 1);
    if (enemy.art !== undefined || profile.eventPolicy === 'authored') art(enemy.art);
    if (profile.eventPolicy === 'authored' || enemy.faction !== undefined) member(enemy.faction, profile.factions, path);
    array(enemy.intents, path, 1);
    for (const intent of enemy.intents) {
      string(intent.name, path);
      if (profile.eventPolicy === 'authored') string(intent.nameZh, path);
      member(intent.type, ['attack', 'block', 'buff', 'debuff', 'summon', 'mixed', 'wait'], path);
      validateEffects(intent.effects.map(effect => {
        if (effect.type === 'summon') need(summons.some(enemy => enemy.id === effect.enemyId), 'missing summon definition');
        if (effect.type === 'add-card') need(injectionIds.has(effect.cardId), 'missing injectable card definition');
        // Tower statuses extend, rather than change, the Classic effect grammar.
        return effect.type === 'status' && Object.hasOwn(TOWER_STATUSES, effect.status) ?
          { ...effect, status: STATUS_IDS.WEAK } : effect;
      }), path, 'intent');
    }
  }
}

const eventFields = {
  gold: [['amount']], 'lose-hp': [['amount'], ['perRemoval']], heal: [['amount']], 'max-hp': [['amount']],
  'full-heal': [[]], 'heal-roll': [['outcomes']], upgrade: [[], ['count', 'random']], remove: [[], ['filter', 'min', 'max']],
  card: [['cardId']], curse: [['cardId']], 'card-offer': [['tier', 'pool', 'choose', 'upgraded']],
  relic: [['faction', 'tier'], ['sameFaction']], give: [[], ['faction', 'tiers']], salvage: [[], ['faction', 'tiers']],
  exchange: [[], ['faction', 'tiers', 'outputFaction', 'outputTier', 'count']], linked: [['itemId']],
  charity: [[]], aid: [[], ['side']], pass: [[]],
};
function validateEventEffect(effect, profile, target) {
  need(effect && Object.hasOwn(eventFields, effect.type), 'unknown event effect');
  const { type } = effect;
  const [required, optional = []] = eventFields[type];
  shape(effect, ['type', ...required], optional, path);
  if (Object.hasOwn(effect, 'amount')) integer(effect.amount, path, type === 'gold' ? -Number.MAX_SAFE_INTEGER : 1);
  for (const key of ['count', 'min', 'max']) if (Object.hasOwn(effect, key)) integer(effect[key], path, 1, 2);
  for (const key of ['random', 'perRemoval', 'sameFaction', 'choose', 'upgraded']) {
    if (Object.hasOwn(effect, key)) need(typeof effect[key] === 'boolean', 'invalid event effect flag');
  }
  for (const faction of [effect.faction, effect.outputFaction].filter(value => value != null)) member(faction, profile.factions, path);
  if (effect.tiers) {
    array(effect.tiers, path, 1, TIERS.length);
    unique(effect.tiers, path);
    effect.tiers.forEach(tier => member(tier, TIERS, path));
  }
  if (Object.hasOwn(effect, 'tier')) member(effect.tier, TIERS, path);
  if (Object.hasOwn(effect, 'outputTier')) member(effect.outputTier, ['next', ...TIERS], path);
  if (Object.hasOwn(effect, 'filter')) member(effect.filter, ['ordinary', 'upgraded', 'starter-or-curse'], path);
  if (type === 'aid') member(effect.side ?? target?.aidSide, ['order', 'chaos'], path);
  if (type === 'card' || type === 'heal-roll') {
    const outcomes = type === 'card' ? [effect] : effect.outcomes;
    array(outcomes, path, 1);
    for (const outcome of outcomes) {
      if (type === 'heal-roll') integer(outcome.heal, path, 1);
      if (Object.hasOwn(outcome, 'cardId')) need(towerCardDefinition(outcome.cardId, 'warrior'), 'unknown event card');
    }
  }
  if (type === 'curse') need(effect.cardId === HUNGOVER.id, 'unknown event curse');
  if (type === 'card-offer') member(effect.pool, ['class', 'local'], path);
  if (type === 'linked') member(effect.itemId, [BOX, CLASP, RING, BLUEPRINT, 'decode', 'memorial'], path);
}
function validateEvent(event, printing, profile) {
  shape(event, ['id', 'title', 'intro', 'cast', 'fixtures', 'choices', 'outcomes', 'hostileEdges'], ['summons'], path);
  bilingual(event.intro);
  array(event.cast, path, 0, 3);
  array(event.fixtures, path, 1);
  array(event.choices, path, 1);
  if (printing.site === 'peaceful') need(!event.summons?.length && !event.hostileEdges.length, 'hostility at a peaceful site');
  const targets = [...event.cast, ...event.fixtures];
  unique(targets.map(target => target.id), path);
  unique(event.choices.map(choice => choice.id), path);
  bilingual(event.outcomes.pass?.text);
  for (const target of targets) {
    bilingual(target.name);
    bilingual(target.lore);
    if (target.art) art(target.art);
    if (profile.eventPolicy === 'authored' && event.cast.includes(target)) {
      member(target.faction, profile.factions, path);
      need(worlds[profile.worldId].factions[target.faction].aidSide === target.aidSide, 'invalid event aid side');
    }
    if (target.combatProfile) {
      need(event.cast.includes(target) && (profile.eventPolicy === 'authored' ?
        target.combatProfile.faction === target.faction : target.combatProfile.id === target.id), 'fight does not match event target');
      need(Object.hasOwn(event.outcomes, target.victoryOutcomeKey), 'missing event victory outcome');
      need(printing.site !== 'peaceful', 'peaceful event has combat');
      validateFight(event.cast.filter(person => person.combatProfile && (person === target || target.group && person.group === target.group))
        .map(person => person.combatProfile), event.summons, profile);
    }
  }
  for (const edge of event.hostileEdges) {
    array(edge, path, 2, 2);
    need(edge[0] !== edge[1] && edge.every(group => event.cast.some(target => target.group === group)), 'invalid hostility edge');
  }
  for (const choice of event.choices) {
    bilingual(choice.label);
    const target = targets.find(target => target.id === choice.target);
    need(choice.target == null || target, 'unknown event target');
    need(Object.hasOwn(event.outcomes, choice.outcomeKey ?? choice.id), 'missing choice outcome');
    for (const effect of [...(choice.cost ?? []), ...(choice.effects ?? [])]) validateEventEffect(effect, profile, target);
  }
  for (const [id, outcome] of Object.entries(event.outcomes)) {
    bilingual(outcome.text);
    const target = event.cast.find(target => target.victoryOutcomeKey === id);
    for (const effect of outcome.effects ?? []) {
      need(target && ['card', 'relic', 'aid'].includes(effect.type), 'invalid victory outcome');
      validateEventEffect(effect, profile, target);
    }
  }
}

export function validateEncounterCatalog(catalog) {
  assertEraData(catalog, path);
  shape(catalog, ['version', 'printings', 'definitions', 'rewardProfiles', 'endpointProfiles', 'worlds'], [], path);
  const { version, printings, definitions, rewardProfiles, endpointProfiles } = catalog;
  need(sameData(catalog.worlds, worlds), 'invalid world capabilities');
  need(version === ENCOUNTER_CATALOG_VERSION, 'unknown catalog version');
  unique(printings.map(printing => printing.id), path);
  for (const profile of Object.values(rewardProfiles)) {
    need(Object.hasOwn(worlds, profile.worldId), 'unknown reward world');
    member(profile.eventPolicy, ['era', 'authored'], path);
    unique(profile.cardIds, path);
    unique(profile.relics.map(relic => relic?.id), path);
    array(profile.factions, path, 2, 2);
    unique(profile.factions, path);
    for (const faction of profile.factions) need(Object.hasOwn(worlds[profile.worldId].factions, faction), 'unknown faction');
    for (const id of profile.cardIds) {
      const card = towerCardDefinition(id, 'warrior');
      need(card, 'unknown reward card');
      member(card.rarity, TIERS, path);
      art(card.art);
    }
    for (const relic of profile.relics) {
      need(relic?.world === profile.worldId, 'unknown reward relic');
      member(relic.faction, profile.factions, path);
      member(relic.rarity, TIERS, path);
      if (relic.art) art(relic.art);
      else if (relic.icon) string(relic.icon, path); // A kernel-provided relic may use the existing generic icon.
    }
  }
  const faces = new Map();
  for (const p of printings) {
    shape(p, ['id', 'faceId', 'kind', 'source', 'title', 'resolverKey', 'definitionRef', 'variant', 'site',
      'rewardProfileId', 'endpointProfileId'], ['artRef', 'iconRef'], path);
    need(typeof p.id === 'string' && /^[a-z0-9][a-z0-9:/-]*$/.test(p.id), 'invalid printing ID');
    string(p.faceId, path);
    member(p.kind, ENCOUNTER_KINDS, path);
    member(p.variant, ['original', 'depth', 'base', 'reprise'], path);
    member(p.site, ['contested', 'peaceful'], path);
    bilingual(p.title);
    need(Object.hasOwn(p, 'artRef') !== Object.hasOwn(p, 'iconRef'), 'missing or ambiguous visual reference');
    if (p.artRef) art(p.artRef);
    else need(p.iconRef === './assets/icon.svg', 'unknown SVG reference');
    shape(p.source, ['sourcePackId', 'routeId', 'depthId', 'worldId', 'star'], [], path);
    const { sourcePackId, routeId, depthId, worldId, star } = p.source;
    const sourcePack = original.find(pack => pack.id === sourcePackId) ?? authored.find(pack => pack.id === sourcePackId);
    const route = routeId === null ? null : TOWER_ROUTES[routeId];
    need(sourcePack?.world === worldId && (sourcePack.star ?? null) === star &&
      (routeId === null ? depthId === null : route?.sourcePackId === sourcePackId && route.depthId === depthId), 'invalid printing source');
    const def = Object.hasOwn(definitions, p.definitionRef) && definitions[p.definitionRef];
    const profile = Object.hasOwn(rewardProfiles, p.rewardProfileId) && rewardProfiles[p.rewardProfileId];
    need(def && profile?.worldId === worldId, 'missing definition or reward profile');
    const endpoint = p.endpointProfileId === null ? null :
      Object.hasOwn(endpointProfiles, p.endpointProfileId) && endpointProfiles[p.endpointProfileId];
    if (p.kind === 'event') {
      need(p.resolverKey === 'event', 'invalid event resolver');
      validateEvent(def, p, profile);
    } else {
      need(p.site === 'contested' && p.resolverKey === (p.kind === 'boss' ? 'duel' : 'combat'), 'invalid combat resolver');
      validateFight(def.enemies, def.summons, profile);
    }
    if (p.kind === 'boss') {
      need(endpoint && endpoint.targets.length === 2 && endpoint.targets[0].entityKind === 'character' &&
        endpoint.targets[1].entityKind === 'object' && endpoint.targets[0].id !== endpoint.targets[1].id, 'missing dual endpoint');
      need(sameData(endpoint.formation, def) && endpoint.hp === def.enemies[0].maxHp && endpoint.hp > 12 && endpoint.hpStep === 6 &&
        endpoint.tributeStep === 5, 'invalid duel or tribute scaling');
      integer(endpoint.tribute, path, 10);
      integer(endpoint.price, path, 1);
      string(endpoint.itemId, path);
    } else need(p.endpointProfileId === null, 'only bosses may have endpoints');
    const semantics = [p.kind, worldId, p.site, def, profile, endpoint];
    need(!faces.has(p.faceId) || sameData(faces.get(p.faceId), semantics), `face collision: ${p.faceId}`);
    faces.set(p.faceId, semantics);
  }
  return catalog;
}

export const ENCOUNTER_CATALOG = deepFreeze(validateEncounterCatalog({
  version: ENCOUNTER_CATALOG_VERSION, printings, definitions, rewardProfiles, endpointProfiles, worlds,
}));
const byId = new Map(printings.map(printing => [printing.id, printing]));
const relicsById = new Map(Object.values(rewardProfiles).flatMap(profile => profile.relics.map(relic => [relic.id, relic])));
export const encounterOrdinaryRelic = id => relicsById.get(id);
export const encounterPrinting = id => byId.get(id) ?? minigamePrinting(id);
export const encounterRewardProfile = printing => rewardProfiles[printing.rewardProfileId];
export const encounterEndpoint = printing => endpointProfiles[printing.endpointProfileId];

export function resolveEncounterPrinting(printing, { aid = 0 } = {}) {
  need(printing && encounterPrinting(printing.id) === printing, 'unknown printing');
  if (printing.gameId) return deepFreeze({ id: printing.id, title: printing.title, choices: [], cast: [], fixtures: [], outcomes: {} });
  const definition = definitions[printing.definitionRef];
  if (printing.resolverKey !== 'duel' || aid === 0) return definition;
  integer(aid, path, -2, 2);
  const [lead, ...rest] = definition.enemies;
  return deepFreeze({ ...definition, enemies: [{ ...lead, maxHp: lead.maxHp - encounterEndpoint(printing).hpStep * aid }, ...rest] });
}
