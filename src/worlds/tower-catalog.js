import { deepFreeze } from '../engine/types.js';
import { floorSkill } from '../engine/world-expedition.js';
import { CURSE_CARDS, STATUS_CARDS } from './affliction-cards.js';
import { ERA_COUNTDOWN_CURSES, ERA_RELICS, FREQUENCY_JAM } from './era-items.js';
import { ERA_PACKS } from './era-rules.js';
import { floorCardPack, storyPackId } from './floor-card-packs.js';
import { classifyHamletCard, classifyHamletRelic, hamletCardDefinition, isTrainingCard } from './hamlet-rules.js';
import { ACT2_BOUND_SKILLS, ACT2_FLOORS, ACT2_LOCAL_CARDS, ACT2_RELICS } from './tower-act2.js';
import { ACT3_BOUND_SKILLS, ACT3_FLOORS, ACT3_LOCAL_CARDS, ACT3_RELICS } from './tower-act3.js';
import { TOWER_CARDS, TOWER_CURSES, TOWER_RELICS } from './tower-keywords.js';

export const TOWER_SCHEMA = 'worlds/7';
export const TOWER_RULES = 'tower/1';
export const TOWER_MODE = 'tower';
export const TOWER_CATALOG_VERSION = 'tower-catalog/1';
export const TOWER_LEDGER_SCHEMA = 'worlds/7-ledger';

const title = (en, zh) => ({ en, 'zh-CN': zh });
export const TOWER_DEPTHS = deepFreeze(Object.fromEntries([
  ['Kiln Mouth', '炉口'], ['Kiln Belly', '炉腹'], ['Kiln Crown', '炉冠'],
  ['Tide-Root Crossing', '潮根渡'], ['Inverted Canopy', '倒悬林'], ['Dreamtide Well', '梦潮井'],
  ['Stitched-Banner Bridge', '缝旗桥'], ['Relief-Guard Keep', '换岗城'], ['Final Belfry', '末钟楼'],
].map(([en, zh], i) => [`tower:${21 + i}`, { depthId: `tower:${21 + i}`, floor: 21 + i, act: 1 + Math.floor(i / 3),
  implemented: i < 6, introduction: ['temper-plate', 'temper', 'overheat', 'energized', 'overload', 'blood-cost',
    'morning-rite', 'hp-loss-count', 'curse-pressure'][i], title: title(en, zh) }]).concat([
  ['side:marsh', { depthId: 'side:marsh', floor: null, act: null, implemented: true, title: title('Glass Marsh Side-Route', '旁路 · 玻璃沼泽') }],
])));

const kilnRoute = (routeId, depthId, star) => ({ routeId: `kiln:${routeId}`, depthId: `tower:${depthId}`,
  sourcePackId: storyPackId('kiln', star), world: 'kiln', star,
  title: floorCardPack(storyPackId('kiln', star)).title });
const kiln = [kilnRoute('year0', 21, 3), kilnRoute('year10', 22, 2), kilnRoute('year20', 23, 1),
  kilnRoute('rebel1', 22, 4), kilnRoute('rebel2', 23, 5), kilnRoute('epilogue0', 23, 0), kilnRoute('epilogue6', 23, 6)];
const authoredFloors = [...ACT2_FLOORS, ...ACT3_FLOORS];
const authoredRoutes = authoredFloors.map(({ routeId, depthId, sourcePackId, world, title }) => ({ routeId, depthId, sourcePackId, world, title }));
const authoredPacks = new Map(authoredFloors.map(pack => [pack.id, pack]));
export const towerAuthoredPack = id => authoredPacks.get(id);
export const towerAct2Pack = id => ACT2_FLOORS.find(pack => pack.id === id);
export const towerFloorPack = id => towerAuthoredPack(id) ?? floorCardPack(id);
export const TOWER_ROUTES = deepFreeze(Object.fromEntries([...kiln, ...authoredRoutes, {
  routeId: 'side:marsh', depthId: 'side:marsh', sourcePackId: storyPackId('marsh', 3), world: 'marsh', star: 3,
  title: TOWER_DEPTHS['side:marsh'].title,
}].map(route => [route.routeId, route])));
export const TOWER_CATALOG = deepFreeze({ version: TOWER_CATALOG_VERSION, depths: TOWER_DEPTHS, routes: TOWER_ROUTES });

// Act III is engine-only behind explicit opt-in; the public depth flags stay dark.
export function towerDepthImplemented(id, maxAct = 2) {
  const depth = TOWER_DEPTHS[id];
  return Boolean(depth && (depth.implemented || depth.act === 3 && maxAct >= 3) &&
    (depth.act === null || depth.act <= maxAct));
}

export function towerRoute(depthId, branch, marshStar = 3) {
  const authored = authoredRoutes.find(route => route.depthId === depthId);
  if (authored) return authored;
  if (depthId === 'side:marsh' && Number.isInteger(marshStar) && marshStar >= 0 && marshStar <= 6) {
    const route = TOWER_ROUTES[depthId];
    return marshStar === 3 ? route : deepFreeze({ ...route, star: marshStar, sourcePackId: storyPackId('marsh', marshStar) });
  }
  const ids = { 'tower:21': 'year0', 'tower:22': branch === 'duel' ? 'year10' : branch === 'deliver' ? 'rebel1' : '',
    'tower:23': branch === 'duel' ? 'year20' : branch === 'deliver' ? 'rebel2' : '' };
  return Object.hasOwn(ids, depthId) ? TOWER_ROUTES[`kiln:${ids[depthId]}`] :
    kiln.find(route => route.routeId === depthId && [0, 6].includes(route.star));
}
export const kilnRouteForStar = star => kiln.find(route => route.star === star);
export const towerEpilogue = branch => TOWER_ROUTES[branch === 'duel' ? 'kiln:epilogue0' : branch === 'deliver' ? 'kiln:epilogue6' : ''];

const art = {
  'scale-fold': 'brass-buckler', 'proofing-hammer': 'brass-brace', 'thousand-forge-chisel': 'kiln-tap',
  'dew-reservoir': 'dew-draught', 'snatch-the-tide': 'flash-boiler', 'borrow-the-vein': 'forge-tonic',
  'canopy-ebb': 'comet-pulse', 'wellbottom-echo': 'meteor-ray', 'moor-the-skiff': 'mirror-prism',
  'watchmans-clapper': 'war-drum', 'banner-rend': 'sundering-arc', 'last-stand-spike': 'iron-shackle',
  'relief-guard-shield': 'shield-wall', overheat: 'cinder-burn', pain: 'greed-debt', doubt: 'dazed',
};
const towerCards = new Map(deepFreeze([...TOWER_CARDS, ...TOWER_CURSES].map(def =>
  [def.id, { ...def, art: `./assets/art/cards/${art[def.id]}.webp` }])
  .concat([...ACT2_LOCAL_CARDS, ...ACT3_LOCAL_CARDS].map(def => [def.id, def]))));
const specialty = new Map([...CURSE_CARDS, ...STATUS_CARDS, FREQUENCY_JAM, ...ERA_COUNTDOWN_CURSES.map(c => c.card)]
  .map(def => [def.id, def]));
export const thinAnvilOffer = deepFreeze({ ...TOWER_RELICS.find(def => def.id === 'thin-anvil-plate'),
  world: 'kiln', faction: 'furnace-kin' });
const newRelics = new Map([...TOWER_RELICS, thinAnvilOffer, ...ACT2_RELICS, ...ACT3_RELICS].map(def => [def.id, def]));
const newSkills = new Map([...ACT2_BOUND_SKILLS, ...ACT3_BOUND_SKILLS].map(skill => [skill.card.id, skill]));
export const towerAct2Skill = id => ACT2_BOUND_SKILLS.find(skill => skill.card.id === id);
export const towerFloorSkill = id => newSkills.get(id) ?? floorSkill(id);
export const towerCardDefinition = (id, heroId) => towerCards.get(id) ?? hamletCardDefinition(id, heroId) ??
  specialty.get(id) ?? towerFloorSkill(id)?.card;
export const towerRelicDefinition = id => newRelics.get(id) ?? ERA_RELICS.find(def => def.id === id);
export const isMasterworkCard = id => towerCards.get(id)?.masterwork === true;
export function classifyTowerCard(instance, heroId) {
  if (!isTrainingCard(instance)) {
    if (newSkills.has(instance?.cardId)) return 'floor-bound';
    const def = towerCards.get(instance?.cardId);
    if (def) return def.combatOnly ? 'combat-curse' : 'ordinary';
  }
  return classifyHamletCard(instance, heroId);
}
export function classifyTowerRelic(id) {
  const def = newRelics.get(id);
  return def ? { kind: 'ordinary', rarity: def.rarity, storyRare: false } : classifyHamletRelic(id);
}
export function isTowerCardUpgradable(instance, heroId) {
  const kind = classifyTowerCard(instance, heroId);
  if (kind !== 'starter' && kind !== 'ordinary') return false;
  const def = towerCardDefinition(instance.cardId, heroId);
  return def.masterwork || (!instance.upgraded && Boolean(def.upgrade));
}

const additions = ['scale-fold', 'thousand-forge-chisel', 'proofing-hammer'];
export function towerLocalCards(world, depthId) {
  const pack = towerAuthoredPack(towerRoute(depthId)?.sourcePackId);
  if (pack?.world === world) return pack.cardIds.map(id => towerCards.get(id));
  return world !== 'kiln' || !depthId ? ERA_PACKS[world].cards :
    [...ERA_PACKS.kiln.cards, ...additions.slice(0, depthId === 'tower:21' ? 2 : 3).map(id => towerCards.get(id))];
}
export const towerRelicAdditions = (world, depthId) => world === 'act3' ? ACT3_RELICS : world === 'act2' ? ACT2_RELICS :
  world === 'kiln' && ['tower:22', 'tower:23'].includes(depthId) ? [thinAnvilOffer] : [];

// Layer intent changes over the resolved Story encounter (its star scaling and aid are already applied).
// Only public enemy intents can introduce Overheat; it is never an opening modifier.
export function towerEncounter(encounter, depthId) {
  if (!['tower:21', 'tower:22', 'tower:23'].includes(depthId)) return encounter;
  const plate = { type: 'status', status: 'temper-plate', target: 'self', amount: 2 };
  const overheat = { type: 'add-card', cardId: 'overheat', amount: 1, pile: 'discardPile' };
  return deepFreeze({ ...encounter, enemies: encounter.enemies.map(enemy => ({ ...enemy,
    intents: enemy.intents.map((intent, i) => {
      const armor = i === 1 && ['slag-runner', 'furnace-warden', 'piston-colossus'].includes(enemy.id);
      const vent = depthId === 'tower:23' && i === 1 && ['piston-colossus', 'valve-keeper'].includes(enemy.id);
      return armor || vent ? { ...intent, type: 'mixed',
        name: `${intent.name} · ${[armor && 'Temper Plate', vent && 'Overheat'].filter(Boolean).join(' + ')}`,
        nameZh: [armor && '淬层 2', vent && '过热（弃牌堆加入一张过热）'].filter(Boolean).join(' · '),
        effects: [...intent.effects, ...(armor ? [plate] : []), ...(vent ? [overheat] : [])] } : intent;
    }),
  })) });
}