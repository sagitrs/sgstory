import { DWARVEN_VEIN_DIG } from '../engine/dwarven-vein-dig.js';
import { KILN_CUP_DUEL } from '../engine/kiln-cup-duel.js';
import { FORGE_OVERHEAT } from '../engine/forge-overheat.js';
import { deepFreeze } from '../engine/types.js';

const id = 'minigame/forge-overheat/v1';
const title = { en: 'Forge Overheat', 'zh-CN': '炉温淬火' };
const cupId = 'minigame/kiln-cup-duel/v1';
const digId = 'minigame/dwarven-vein-dig/v1';
export const MINIGAME_PRINTINGS = deepFreeze([{
  id, faceId: id, title, gameId: FORGE_OVERHEAT, kind: 'event', site: 'peaceful',
  source: { sourcePackId: 'f21-1', routeId: 'kiln:year20', depthId: 'tower:23', worldId: 'kiln', star: 1 },
  sourceTitle: { en: 'Kiln Crown · F21-1 / F21-5', 'zh-CN': '炉冠 · F21-1 / F21-5' },
  iconRef: './assets/icon.svg', resolverKey: 'minigame', variant: 'minigame', definitionRef: id,
  rewardProfileId: 'kiln', endpointProfileId: null,
}, {
  id: cupId, faceId: cupId, title: { en: 'Kiln Cup Duel', 'zh-CN': '熔炉拼酒局' },
  gameId: KILN_CUP_DUEL, kind: 'event', site: 'peaceful',
  source: { sourcePackId: 'f21-3', routeId: 'kiln:year0', depthId: 'tower:21', worldId: 'kiln', star: 1 },
  sourceTitle: { en: 'Kiln Mouth · F21-3', 'zh-CN': '炉口 · F21-3' },
  iconRef: './assets/icon.svg', resolverKey: 'minigame', variant: 'minigame', definitionRef: cupId,
  rewardProfileId: 'kiln', endpointProfileId: null,
}, {
  id: digId, faceId: digId, title: { en: 'Dwarven Vein Dig', 'zh-CN': '矮人掘金道' },
  gameId: DWARVEN_VEIN_DIG, kind: 'event', site: 'peaceful',
  source: { sourcePackId: 'f21-2', routeId: 'kiln:year10', depthId: 'tower:22', worldId: 'kiln', star: 1 },
  sourceTitle: { en: 'Kiln Belly · F21-2 / F21-4', 'zh-CN': '炉腹 · F21-2 / F21-4' },
  iconRef: './assets/icon.svg', resolverKey: 'minigame', variant: 'minigame', definitionRef: digId,
  rewardProfileId: 'kiln', endpointProfileId: null,
}]);
const byId = new Map(MINIGAME_PRINTINGS.map(printing => [printing.id, printing]));
export const minigamePrinting = id => byId.get(id);
