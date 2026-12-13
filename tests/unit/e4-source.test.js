import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { sandboxPoolFromPreset } from '../../src/engine/sandbox-deal.js';
import { endpointTargetName, sandboxTranslator } from '../../src/ui/sandbox-pool-copy.js';
import { ENCOUNTER_CATALOG, encounterPrinting } from '../../src/worlds/encounter-catalog.js';
import { floorCardPack } from '../../src/worlds/floor-card-packs.js';
import { MINIGAME_PRINTINGS, minigamePrinting } from '../../src/worlds/minigame-printings.js';
import { TOWER_DEPTHS } from '../../src/worlds/tower-catalog.js';
import { cinder, games, noDepth, profiles, reconstruction, unnamed } from '../fixtures/e4-source-cases.mjs';

const locales = ['en', 'zh-CN'];
const ids = rows => rows.map(row => row.id).sort();
const sources = new Map([...profiles, reconstruction].map(row => [row.preset, row]));
// Index by stable printing ID so a misassigned source cannot select its own expectation.
const catalogCases = ENCOUNTER_CATALOG.printings.map(p => [p, sources.get(p.id.split('/')[1])]);

test('all catalog printings retain their preset pack and depth', () => {
  for (const [printing, row] of catalogCases) {
    const { id, source } = printing;
    assert.ok(row, id);
    assert.equal(source.sourcePackId, row.pack, id);
    assert.equal(source.routeId, row.depth === null ? null : row.preset, id);
    assert.equal(source.depthId, row.depth === null ? null : `tower:${row.depth}`, id);
  }
});

function checkSource(printing, row) {
  const { source, id } = printing;
  assert.equal(id, row.id);
  assert.equal(printing.variant, row.variant, id);
  assert.equal(source.sourcePackId, row.pack, id);
  assert.equal(source.depthId, row.depth === null ? null : `tower:${row.depth}`, id);
  if (row.depth === null) {
    assert.deepEqual(floorCardPack(row.pack).title, row.title, id);
  } else {
    assert.equal(TOWER_DEPTHS[source.depthId].floor, row.depth, id);
    assert.deepEqual(TOWER_DEPTHS[source.depthId].title, row.site, id);
  }
}

test('21 sandbox presets bind the exact boss, source and bilingual duel and delivery targets', () => {
  const { endpointProfiles } = ENCOUNTER_CATALOG;
  assert.equal(profiles.length, 21);
  assert.deepEqual(Object.keys(endpointProfiles).sort(), ids(profiles));
  for (const row of profiles) {
    const { id, preset } = row;
    assert.deepEqual(sandboxPoolFromPreset(preset).boss, [id], preset);
    const printing = encounterPrinting(id);
    assert.equal(printing.endpointProfileId, id);
    checkSource(printing, row);
    const { targets } = endpointProfiles[id];
    assert.deepEqual(targets.map(t => t.entityKind), ['character', 'object'], id);
    for (const locale of locales) {
      assert.deepEqual(targets.map(t => endpointTargetName(t, locale)), row.targets[locale], id);
    }
  }
});

test('unnamed endpoints use the localized fallback for their role', () => {
  for (const [target, names] of unnamed) for (const locale of locales) {
    assert.equal(endpointTargetName(target, locale), names[locale]);
  }
});

test('playable and saved minigame versions retain the authored source and all packs', () => {
  assert.deepEqual(ids(MINIGAME_PRINTINGS), ids(games.filter(g => g.active)));
  for (const row of games) {
    const printing = minigamePrinting(row.id);
    checkSource(printing, row);
    for (const locale of locales) {
      assert.equal(printing.sourceTitle[locale], `${row.site[locale]} · ${row.packCodes.join(' / ')}`, row.id);
    }
  }
});

// Wave 0 predates both the formatter and the Chinese layers correction.
// A present module must load successfully, including all its dependencies.
const moduleUrl = new URL('../../src/ui/sandbox-source.js', import.meta.url);
const integration = { skip: existsSync(moduleUrl) ? false : 'Awaiting Wave 1 sandbox-source.js' };

test('Chinese layers copy names the card settings', integration, () => {
  assert.equal(sandboxTranslator('zh')('layers'), '遭遇池决定遇见谁，试牌设置决定测试哪些牌');
});

test('Chinese sandbox labels, errors, details and summaries contain no Card Lab', async () => {
  const { encounterPicker, encounterDetails, mixPicker, poolFooter, runPoolMarkup } =
    await import('../../src/ui/sandbox-pool-view.js');
  const { newDraft, projectStart } = await import('../../src/ui/sandbox-lanes.js');
  const draft = newDraft('build-route');
  const { pool, mix } = draft;
  const zh = sandboxTranslator('zh');
  const keys = `pool runPool presets edit use add normal elite event boss normalShort source all
    select clear details shared original depth base reprise variant formation cast fixtures peaceful
    contract duel deliver freight tribute tributeBase shopPrice needBoth needNormal needBoss quiet
    move readOnly empty mixStop startingJob mix lootJobs includeLocal needJob on off stop`;
  const copy = [
    ...keys.split(/\s+/).map(key => zh(key, 1)),
    projectStart(draft, { failed: true }).disabledReason['zh-CN'],
    encounterPicker(pool, 'zh'), mixPicker(mix, 'zh'), runPoolMarkup(pool, 'zh', mix),
    ...[...ENCOUNTER_CATALOG.printings, ...MINIGAME_PRINTINGS].map(p => encounterDetails(p, 'zh')),
  ];
  // Only the footer contains the pending Wave 1 layers string.
  if (!integration.skip) copy.push(poolFooter('zh'), zh('layers'));
  for (const html of copy) assert.doesNotMatch(html, /Card\s+Lab/i);
});

test('every printing separates the scene from expert pack codes in both languages', integration, async () => {
  const { sourceLabel, formatSourceLine } = await import(moduleUrl);
  const cases = [...catalogCases, ...games.map(row => [minigamePrinting(row.id), row])];
  for (const [printing, row] of cases) for (const locale of locales) {
    const zh = locale === 'zh-CN';
    const context = `${printing.id} ${locale}`;
    assert.ok(row, context);
    const site = row.site[locale], floor = row.depth === null ? null : `F${row.depth}`;
    const { packCodes } = row;
    const label = sourceLabel(printing, locale);
    assert.ok(Object.isFrozen(label), context);
    assert.deepEqual(label, { site, floor, packCodes, variant: printing.variant }, context);
    const normal = `${zh ? '原场景' : 'Origin'} · ${floor ? floor + ' ' : ''}${site}`;
    const extra = `${zh ? '来源包编号' : 'Source packs'} ${packCodes.join(' / ')}`;
    assert.equal(formatSourceLine(printing, locale, { expert: false }), normal, context);
    assert.equal(formatSourceLine(printing, locale, { expert: true }), `${normal} · ${extra}`, context);
  }
});

test('neither a display title nor a pack number proves a scene floor', integration, async () => {
  const { sourceLabel, formatSourceLine } = await import(moduleUrl);
  for (const locale of locales) {
    const { site, floor } = sourceLabel(noDepth, locale);
    assert.equal(floor, null);
    assert.equal(site, cinder[locale]);
    const origin = locale === 'zh-CN' ? '原场景' : 'Origin';
    assert.equal(formatSourceLine(noDepth, locale, { expert: false }), `${origin} · ${site}`);
  }
});
