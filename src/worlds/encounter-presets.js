import { check, deepFreeze, string, unique } from '../engine/types.js';
import { ENCOUNTER_CATALOG, encounterPrinting } from './encounter-catalog.js';
import { floorCardPack } from './floor-card-packs.js';
import { TOWER_DEPTHS, TOWER_ROUTES } from './tower-catalog.js';

const text = (en, zh) => ({ en, 'zh-CN': zh });
export const FLOOR_PRESET_GROUPS = deepFreeze({
  original: text('Original Kiln', '原版 · 炉窑'),
  marsh: text('Glass Marsh Bypass', '玻璃沼泽旁路'),
  act1: text('Act I · Tower Kiln', '第一幕 · 塔内炉窑'),
  act2: text('Act II', '第二幕'),
  act3: text('Act III', '第三幕'),
});

const presets = new Map();
const originals = new Map();
for (const p of ENCOUNTER_CATALOG.printings) {
  if (p.variant !== 'original') continue;
  const id = p.source.sourcePackId;
  if (!originals.has(id)) originals.set(id, []);
  originals.get(id).push(p);
}
for (const [id, entries] of originals) {
  const pack = floorCardPack(id);
  const group = pack.world === 'marsh' ? 'marsh' : 'original';
  const label = FLOOR_PRESET_GROUPS[group];
  const badge = `F${pack.floor}-${pack.star}★`;
  const title = text(`${label.en} · ${badge} · ${pack.title.en}`, `${label['zh-CN']} · ${badge} · ${pack.title['zh-CN']}`);
  presets.set(id, { id, group, title,
    printingIds: entries.map(p => p.id) });
}

const routePrintings = new Map();
for (const p of ENCOUNTER_CATALOG.printings) if (p.source.routeId) {
  const id = p.source.routeId;
  if (!routePrintings.has(id)) routePrintings.set(id, []);
  routePrintings.get(id).push(p);
}
for (const [id, entries] of routePrintings) {
  const route = TOWER_ROUTES[id];
  const depth = TOWER_DEPTHS[route.depthId];
  const group = `act${depth.act}`;
  const title = entries[0].variant === 'depth' ? text(`${depth.title.en} · ${route.title.en}`, `${depth.title['zh-CN']} · ${route.title['zh-CN']}`) : route.title;
  // Unchanged Story encounters are represented by their original printing, not
  // by a second toggle with no gameplay distinction.
  const replaced = (original, depth) => original.kind === depth.kind &&
    ENCOUNTER_CATALOG.definitions[original.definitionRef].id === ENCOUNTER_CATALOG.definitions[depth.definitionRef].id;
  const unchanged = (originals.get(route.sourcePackId) ?? []).filter(p => !entries.some(other => replaced(p, other)));
  check(!presets.has(id), 'floor presets', 'duplicate preset ID');
  presets.set(id, { id, group, title, printingIds: [...entries, ...unchanged].map(p => p.id) });
}
const registered = [...presets.values()];
for (const p of registered) {
  string(p.title.en, 'floor presets');
  string(p.title['zh-CN'], 'floor presets');
  unique(p.printingIds, 'floor presets');
  check(Object.hasOwn(FLOOR_PRESET_GROUPS, p.group) && p.printingIds.length && p.printingIds.every(encounterPrinting),
    'floor presets', 'invalid preset reference');
}
for (const locale of ['en', 'zh-CN']) unique(registered.map(p => p.title[locale]), `floor presets title.${locale}`);
export const FLOOR_PRESETS = deepFreeze(registered);
export const encounterPreset = id => presets.get(id);
export const DEFAULT_ENCOUNTER_PRESET_ID = 'f21-3';
