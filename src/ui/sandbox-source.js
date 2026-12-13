import { deepFreeze } from '../engine/types.js';
import { floorCardPack } from '../worlds/floor-card-packs.js';
import { TOWER_DEPTHS, TOWER_ROUTES } from '../worlds/tower-catalog.js';
import { worldsTranslator } from './worlds-copy.js';

const isZh = locale => locale === 'zh' || locale === 'zh-CN';
const localized = (title, locale) => title[isZh(locale) ? 'zh-CN' : 'en'];
const floorCode = depth => depth?.floor == null ? null : `F${depth.floor}`;

// The climb packs serving each Kiln depth, taken from the verified route table.
// Sorting keeps "F21-1 / F21-5" stable regardless of route registration order.
const depthPackCodes = (() => {
  const codes = new Map();
  for (const route of Object.values(TOWER_ROUTES)) {
    if (route.world !== 'kiln' || !Number.isInteger(route.star) || route.star < 1 || route.star > 5) continue;
    const pack = floorCardPack(route.sourcePackId);
    if (!pack) continue;
    const list = codes.get(route.depthId) ?? [];
    list.push(`F${pack.floor}-${pack.star}`);
    codes.set(route.depthId, list);
  }
  for (const list of codes.values()) list.sort();
  return codes;
})();

// Explicit origin mapping for the minigame printings. A minigame source record
// names only its own pack; the scene is served by every climb pack at the same
// depth. Site and floor come from the verified depth table, never display text.
const minigameOrigin = (depthId, packCodes) => deepFreeze({
  site: TOWER_DEPTHS[depthId].title, floor: floorCode(TOWER_DEPTHS[depthId]), packCodes,
});
const MINIGAME_ORIGINS = deepFreeze({
  'minigame/forge-overheat/v1': minigameOrigin('tower:23', ['F21-1', 'F21-5']),
  'minigame/kiln-cup-duel/v1': minigameOrigin('tower:21', ['F21-3']),
  'minigame/kiln-cup-duel/v2': minigameOrigin('tower:21', ['F21-3']),
  'minigame/dwarven-vein-dig/v1': minigameOrigin('tower:22', ['F21-2', 'F21-4']),
  'minigame/dwarven-vein-dig/v2': minigameOrigin('tower:22', ['F21-2', 'F21-4']),
});

const packCodesForDepth = depthId => {
  const climb = depthPackCodes.get(depthId);
  if (climb?.length) return [...climb];
  const floor = floorCode(TOWER_DEPTHS[depthId]);
  return floor ? [floor] : [];
};
const originWorldName = (worldId, lang) => worldId === 'kiln' || worldId === 'marsh' ? worldsTranslator(lang)(worldId) : null;

// Origin facts from verified source data only: explicit minigame mapping, else
// the source depth, else the original world. A floor is reported only when the
// source carries one; display strings are never parsed to guess a floor.
export function sourceLabel(printing, locale) {
  if (!printing || typeof printing !== 'object') return deepFreeze({ site: null, floor: null, packCodes: [], variant: null });
  const variant = typeof printing.variant === 'string' ? printing.variant : null;
  const explicit = MINIGAME_ORIGINS[printing.id];
  if (explicit) return deepFreeze({ site: localized(explicit.site, locale), floor: explicit.floor,
    packCodes: [...explicit.packCodes], variant });
  const source = printing.source;
  if (!source || typeof source !== 'object') return deepFreeze({ site: null, floor: null, packCodes: [], variant });
  const depth = source.depthId == null ? null : TOWER_DEPTHS[source.depthId];
  if (depth) return deepFreeze({ site: localized(depth.title, locale), floor: floorCode(depth),
    packCodes: packCodesForDepth(source.depthId), variant });
  const pack = floorCardPack(source.sourcePackId);
  return deepFreeze({ site: originWorldName(source.worldId, isZh(locale) ? 'zh' : 'en'), floor: null,
    packCodes: pack ? [`F${pack.floor}-${pack.star}`] : [], variant });
}

const originText = { en: 'Origin', 'zh-CN': '原场景' };
const packsText = { en: 'Source packs', 'zh-CN': '来源包编号' };

export function formatSourceLine(printing, locale, { expert = false } = {}) {
  const { site, floor, packCodes } = sourceLabel(printing, locale);
  const lang = isZh(locale) ? 'zh-CN' : 'en';
  const head = site ? `${originText[lang]} · ${floor ? `${floor} ` : ''}${site}` : originText[lang];
  return expert && packCodes.length ? `${head} · ${packsText[lang]} ${packCodes.join(' / ')}` : head;
}
