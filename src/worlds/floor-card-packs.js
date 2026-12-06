import { assertEraData } from '../engine/world-era-events.js';
import { array, check, deepFreeze, member, sameData, shape, string, unique } from '../engine/types.js';
import { validateEraFactionCoverage } from './era-factions.js';
import { ORDINARY_ERA_RELICS } from './era-items.js';
import { DELIVERY_GOODS, ERA_EVENTS, ERA_PACKS, eraPeacefulSite, LOCAL_FACTIONS, TIERS } from './era-rules.js';
import { EXPEDITION_WORLDS } from './expedition-defs.js';
import { floor21Kiln } from './floor21-kiln.js';
import { floor22Marsh } from './floor22-marsh.js';

export const FLOOR_PACK_VERSION = 'floor-pack/1';
const floors = { kiln: floor21Kiln, marsh: floor22Marsh };
const stars = [0, 1, 2, 3, 4, 5, 6];
const path = 'floor card packs';
const need = (ok, reason) => check(ok, path, reason);

export function storyPackId(world, star) {
  need(Object.hasOwn(floors, world) && stars.includes(star), 'unknown world or star');
  return `f${floors[world].floor}-${star}`;
}

// Pack labels follow the Story era names; the content copy lives in the event/site definitions.
function packTitle(world, star) {
  const title = (en, zh) => ({ en, 'zh-CN': zh });
  if (world === 'marsh') {
    if (star === 0) return title('Paper Timetable', '纸面班表');
    if (star === 6) return title('Light-Sign Timetable', '光纹班表');
    return title('Contested', '争夺中');
  }
  if (star === 6) return title('New Order', '新序确立');
  if (star >= 4) {
    const numeral = star === 4 ? 'I' : 'II';
    return title(`Rebel Supply Route ${numeral}`, `叛军补给线 ${numeral}`);
  }
  const year = 10 * (3 - star);
  return title(`Year ${year}${star === 0 ? ' · Reconstruction District' : ''}`,
    `第${year}年${star === 0 ? ' · 重建区' : ''}`);
}

const scalingProfile = (world, star) => world === 'kiln' ? `kiln-k${Math.abs(3 - star)}` : 'marsh-w5';
const eventsAt = (world, star) => world === 'kiln' ? ERA_EVENTS.kiln[star] : ERA_EVENTS.marsh;
const stopFixtureId = site => site.targets.find(target => target.entityKind === 'object').id;
const eventRevision = (world, star) => world === 'marsh' ? 'w5-marsh' : star >= 4 ? 'w5-supply' : `w5-year-${10 * (3 - star)}`;
const encounters = (world, kind) => ERA_PACKS[world].enemies[kind];

function makePack(world, star) {
  const { floor, theme } = floors[world];
  const id = storyPackId(world, star);
  const climb = star >= 1 && star <= 5;
  const district = world === 'kiln' && star === 0;
  const layout = climb ? 'climb11' : district ? 'district4' : 'settled-stop';
  const profile = scalingProfile(world, star);
  const fightCards = kind => climb ? encounters(world, kind).map(({ id: baseId }) => ({
    kind, sourceId: `${id}/${kind}/${baseId}`, baseId, variantKey: `${world}/${kind}/${profile}/${baseId}`, scalingProfile: profile,
  })) : [];
  const site = climb ? 'contested' : district ? 'peaceful' : 'stop-service';
  const eventIds = climb || district ? eventsAt(world, star).map(event => event.id) : [stopFixtureId(eraPeacefulSite(world, star))];
  return { version: FLOOR_PACK_VERSION, id, world, floor, star, layout, title: packTitle(world, star), customSelectable: climb || district,
    combatCards: fightCards('normal'), eliteCards: fightCards('elite'),
    eventCards: eventIds.map(eventId => ({ kind: 'event', sourceId: `${id}/event/${eventId}`, eventId,
      variantKey: `${world}/event/${eventId}/${site === 'stop-service' ? 'w5-stop' : eventRevision(world, star)}`, site })),
    bossCards: fightCards('boss'),
    rewardPool: {
      worldCardIds: ERA_PACKS[world].cards.map(card => card.id),
      ordinaryRelicIds: ORDINARY_ERA_RELICS.filter(relic => relic.world === world).map(relic => relic.id),
      factions: LOCAL_FACTIONS[world],
      delivery: climb ? { itemId: DELIVERY_GOODS[world].id, price: DELIVERY_GOODS[world].price,
        tributeBase: EXPEDITION_WORLDS[world].endpoint.chaos.base } : null,
      palette: world, backdrop: theme.art,
    },
  };
}

const authored = Object.keys(floors).flatMap(world => stars.map(star => makePack(world, star)));
export const FLOOR_CARD_LISTS = Object.freeze({ combatCards: 'normal', eliteCards: 'elite', eventCards: 'event', bossCards: 'boss' });

function eventDefinition({ world, star }, { eventId, site }) {
  if (site === 'stop-service') {
    const stop = eraPeacefulSite(world, star);
    return stop && stopFixtureId(stop) === eventId ? deepFreeze(stop) : undefined;
  }
  return eventsAt(world, star)?.find(event => event.id === eventId);
}

// Resolve from the pinned catalog, including the already-projected Marsh normals and elites.
export function resolvePackCard(pack, card, aid = 0) {
  if (card.kind === 'event') return eventDefinition(pack, card);
  const encounter = encounters(pack.world, card.kind).find(def => def.id === card.baseId);
  const k = card.scalingProfile === 'marsh-w5' ? 0 : Number(card.scalingProfile.at(-1));
  const boss = card.kind === 'boss';
  if (!boss && k === 0) return encounter;
  return deepFreeze({ ...encounter, enemies: encounter.enemies.map(enemy => ({
    ...enemy,
    maxHp: boss ? enemy.maxHp + 28 * k - 6 * aid : Math.ceil(enemy.maxHp * (1 + 0.25 * k)),
    intents: k === 0 ? enemy.intents : enemy.intents.map((intent, i) => {
      const effects = intent.effects.map(effect => effect.type === 'attack' ? { ...effect, amount: effect.amount + k } : effect);
      if (boss && i < 2) {
        effects.push({ type: 'attack', amount: (i === 0 ? 6 : 5) + 2 * k });
        return { ...intent, type: 'mixed', effects };
      }
      return { ...intent, effects };
    }),
  })) });
}

// The engine has no filesystem access. Accept only paths on pinned definitions;
// the catalog test checks those references against the shipped WebP files.
const artPath = art => need(typeof art === 'string' && /^\.\/assets\/art\/(?:worlds|enemies|cards|relics)\/[a-z0-9-]+\.webp$/.test(art), 'invalid art path');
const checkArt = def => { if (Object.hasOwn(def, 'art')) artPath(def.art); };

export function validateFloorCardPacks(packs) {
  assertEraData(packs, path);
  array(packs, path, authored.length, authored.length);
  const sourceIds = new Set();
  const variants = new Map();
  for (const [i, pack] of packs.entries()) {
    const expected = authored[i];
    shape(pack, Object.keys(expected), [], path);
    for (const key of ['version', 'id', 'world', 'floor', 'star', 'layout', 'customSelectable']) {
      need(pack[key] === expected[key], `invalid ${key} at ${expected.id}`);
    }
    shape(pack.title, ['en', 'zh-CN'], [], path);
    for (const text of Object.values(pack.title)) string(text, path);
    const { world, rewardPool } = pack;
    shape(rewardPool, Object.keys(expected.rewardPool), [], path);
    if (rewardPool.delivery !== null) shape(rewardPool.delivery, ['itemId', 'price', 'tributeBase'], [], path);
    artPath(rewardPool.backdrop);
    need(rewardPool.backdrop === floors[world].theme.art, 'unknown backdrop art');
    need(sameData(rewardPool.factions, LOCAL_FACTIONS[world]), 'unknown or misordered reward factions');
    for (const [key, defs, count] of [
      ['worldCardIds', ERA_PACKS[world].cards, 8],
      ['ordinaryRelicIds', ORDINARY_ERA_RELICS.filter(relic => relic.world === world), world === 'kiln' ? 19 : 6],
    ]) {
      const ids = rewardPool[key];
      array(ids, path, count, count);
      unique(ids, path);
      need(ids.every((id, n) => id === defs[n]?.id), `unknown or misordered ${key}`);
      for (const def of defs) {
        member(def.rarity, TIERS, path);
        if (key === 'ordinaryRelicIds') member(def.faction, rewardPool.factions, path);
        checkArt(def);
      }
    }
    need(sameData(rewardPool, expected.rewardPool), 'invalid reward pool');

    for (const [list, kind] of Object.entries(FLOOR_CARD_LISTS)) {
      array(pack[list], path, expected[list].length, expected[list].length);
      for (const [n, card] of pack[list].entries()) {
        const reference = expected[list][n];
        shape(card, Object.keys(reference), [], path);
        need(card.kind === kind, 'wrong card kind');
        need(!sourceIds.has(card.sourceId), 'duplicate sourceId');
        sourceIds.add(card.sourceId);
        string(card.variantKey, path);
        let semantics;
        if (kind === 'event') {
          need(card.site === reference.site, 'invalid event site');
          const event = eventDefinition(pack, card);
          need(event, 'unknown event or service reference');
          if (card.site !== 'stop-service') {
            const enemies = event.cast.flatMap(person => person.combatProfile ? [person.combatProfile] : []);
            validateEraFactionCoverage([{ enemies, summons: event.summons }]);
            [...event.cast, ...event.fixtures, ...enemies, ...(event.summons ?? [])].forEach(checkArt);
          }
          // Keep the complete event, including cast, actions, outcomes and hostility.
          semantics = [world, kind, card.site, event];
        } else {
          need(card.scalingProfile === scalingProfile(world, pack.star), 'invalid scalingProfile');
          const def = encounters(world, kind).find(def => def.id === card.baseId);
          need(def, 'unknown encounter reference');
          validateEraFactionCoverage([def]);
          [...def.enemies, ...(def.summons ?? [])].forEach(checkArt);
          // A base definition and its scaling profile determine resolution for every aid value.
          semantics = [world, kind, card.scalingProfile, def];
        }
        need(!variants.has(card.variantKey) || sameData(variants.get(card.variantKey), semantics), 'variantKey changes play semantics');
        variants.set(card.variantKey, semantics);
        need(sameData(card, reference), 'incorrect card ID, variantKey or authored order');
      }
    }
  }
  return deepFreeze(packs);
}

export const FLOOR_CARD_PACKS = validateFloorCardPacks(authored);
export const CUSTOM_SELECTABLE_PACK_IDS = Object.freeze(FLOOR_CARD_PACKS.filter(pack => pack.customSelectable).map(pack => pack.id));
const packsById = new Map(FLOOR_CARD_PACKS.map(pack => [pack.id, pack]));
export const floorCardPack = id => packsById.get(id);
