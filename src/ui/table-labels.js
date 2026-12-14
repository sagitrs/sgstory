// Static table-version copy only. This module is deliberately dependency-free:
// entry screens, sandbox lanes and tavern hosts can import it without pulling
// any engine, cinema, art, audio, storage or DOM code.
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};

const copy = (en, zh) => freeze({ en, 'zh-CN': zh });

// gameId -> face/printing identity and player-facing copy. `legacy` is the
// version that a resumed or explicitly chosen old table keeps using.
const versions = [{
  gameId: 'kiln-cup-duel/2',
  printingId: 'minigame/kiln-cup-duel/v2',
  legacy: false,
  cup: true,
  name: copy('Pantheon Cup', '诸神酒桌'),
  badge: copy('Default · 3 cups', '默认 · 3 杯'),
  blurb: copy('Three shuffled brews with Tarot and trials. Tolerance follows final Tipsy.',
    '三杯神酿配塔罗与试炼，酒量按终局醉意成长。'),
}, {
  gameId: 'kiln-cup-duel/1',
  printingId: 'minigame/kiln-cup-duel/v1',
  legacy: true,
  cup: true,
  name: copy('Classic Cup Passing', '递杯旧玩法'),
  badge: copy('Legacy · 5 cups', '旧版 · 5 杯'),
  blurb: copy('Five cups passed between seats with Nose, Cool Rag and Tin Lid.',
    '五杯在旅人与司炉人之间递饮，可用闻香、冷布与锡盖。'),
}, {
  gameId: 'forge-overheat/1',
  printingId: 'minigame/forge-overheat/v1',
  legacy: false,
  cup: false,
  name: copy('Forge Overheat', '炉温淬火'),
  badge: copy('Current', '现行'),
  blurb: copy('Draw coals toward 21°. Overheat only pays scrap gold.',
    '逐块添炭逼近 21°，过热只回收废料金币。'),
}, {
  gameId: 'dwarven-vein-dig/2',
  printingId: 'minigame/dwarven-vein-dig/v2',
  legacy: false,
  cup: false,
  name: copy('Dwarven Vein Dig · Saboteur Duel', '矮人掘金道 · 破坏者对抗版'),
  badge: copy('Current', '现行'),
  blurb: copy('Six-lane dig against a saboteur. Connect the target before the mine collapses.',
    '六列掘进对抗破坏者，在塌方前接通目标。'),
}, {
  gameId: 'dwarven-vein-dig/1',
  printingId: 'minigame/dwarven-vein-dig/v1',
  legacy: true,
  cup: false,
  name: copy('Dwarven Vein Dig', '矮人掘金道'),
  badge: copy('Legacy', '旧版'),
  blurb: copy('Original five-lane dig. Resumes with its stored commands and rules.',
    '旧版五列掘进，按原存档命令与规则续玩。'),
}];

const normalizeLocale = locale => locale === 'zh' || locale === 'zh-CN' ? 'zh-CN' : 'en';
const byId = new Map(versions.map(entry => [entry.gameId, freeze(entry)]));
export const TABLE_VERSIONS = freeze(versions.map(entry => byId.get(entry.gameId)));
export const TABLE_VERSION_IDS = freeze(TABLE_VERSIONS.map(entry => entry.gameId));

export const tableVersionEntry = gameId => byId.get(gameId) ?? null;
export const tableVersionLabel = (gameId, locale) => tableVersionEntry(gameId)?.name[normalizeLocale(locale)] ?? null;
export const tableVersionBadge = (gameId, locale) => tableVersionEntry(gameId)?.badge[normalizeLocale(locale)] ?? null;
export const isLegacyTableVersion = gameId => tableVersionEntry(gameId)?.legacy === true;

// Creation-boundary toggle copy. Only the two cup versions are selectable at a
// fresh Story/Sandbox start; unrelated tables return null rather than inventing
// a cup option.
export function cupRuleOptionCopy(gameId, locale) {
  const entry = tableVersionEntry(gameId);
  if (!entry?.cup) return null;
  const lang = normalizeLocale(locale);
  return freeze({
    value: entry.gameId,
    gameId: entry.gameId,
    printingId: entry.printingId,
    name: entry.name[lang],
    badge: entry.badge[lang],
    blurb: entry.blurb[lang],
    legacy: entry.legacy,
    default: !entry.legacy,
  });
}
