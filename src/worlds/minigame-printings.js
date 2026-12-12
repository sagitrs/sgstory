import { KILN_CUP_DUEL_V2 } from '../engine/pantheon-cup-duel.js';
import { DWARVEN_VEIN_DIG, DWARVEN_VEIN_DIG_V2 } from '../engine/dwarven-vein-dig.js';
import { KILN_CUP_DUEL } from '../engine/kiln-cup-duel.js';
import { FORGE_OVERHEAT } from '../engine/forge-overheat.js';
import { deepFreeze } from '../engine/types.js';

const id = 'minigame/forge-overheat/v1';
const title = { en: 'Forge Overheat', 'zh-CN': '炉温淬火' };
const cupId = 'minigame/kiln-cup-duel/v1';
export const LEGACY_CUP_PRINTING = cupId;
export const PANTHEON_CUP_PRINTING = 'minigame/kiln-cup-duel/v2';
export const LEGACY_DIG_PRINTING = 'minigame/dwarven-vein-dig/v1';
export const SABOTEUR_DIG_PRINTING = 'minigame/dwarven-vein-dig/v2';
const digId = LEGACY_DIG_PRINTING;
const originalPrintings = deepFreeze([{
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
const saboteur = {
  ...originalPrintings[2], id: SABOTEUR_DIG_PRINTING, faceId: SABOTEUR_DIG_PRINTING,
  definitionRef: SABOTEUR_DIG_PRINTING, gameId: DWARVEN_VEIN_DIG_V2,
  title: { en: 'Dwarven Vein Dig · Saboteur Duel', 'zh-CN': '矮人掘金道 · 破坏者对抗版' },
};
export const MINIGAME_PRINTINGS = deepFreeze([...originalPrintings.slice(0, 2), saboteur]);
const byId = new Map([...originalPrintings, saboteur].map(printing => [printing.id, printing]));
byId.set(PANTHEON_CUP_PRINTING, deepFreeze({
  ...originalPrintings[1], id: PANTHEON_CUP_PRINTING, faceId: PANTHEON_CUP_PRINTING,
  definitionRef: PANTHEON_CUP_PRINTING, gameId: KILN_CUP_DUEL_V2,
  title: { en: 'Pantheon Cup Duel', 'zh-CN': '诸神酒桌 · 塔罗酒诡' },
}));
export const minigamePrinting = id => byId.get(id);
