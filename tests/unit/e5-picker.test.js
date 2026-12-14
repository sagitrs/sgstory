import assert from 'node:assert/strict';
import test from 'node:test';
import { G1c, G2c, P1, P2, isCupPrintingId } from '../../src/engine/cup-version.js';
import { createCustomRun, isInstantPlaytest, isMix, isSandboxV2 } from '../../src/engine/custom-run.js';
import { ENCOUNTER_KINDS, encounterPrinting } from '../../src/worlds/encounter-catalog.js';
import { DEFAULT_ENCOUNTER_PRESET_ID, FLOOR_PRESETS } from '../../src/worlds/encounter-presets.js';
import { LEGACY_DIG_PRINTING, MINIGAME_PRINTINGS, SABOTEUR_DIG_PRINTING } from '../../src/worlds/minigame-printings.js';
import { createLaneDrafts, newDraft, projectStart, setCupVersion } from '../../src/ui/sandbox-lanes.js';
import { applyCupVersion, applyPreset, cupVersionOptions, cupVersionPicker, DEFAULT_CUP_GAME_ID, encounterDetails,
  initialPool, minigamePrintingsFor, poolCupIssue, poolCupPrintingId } from '../../src/ui/sandbox-pool-view.js';
import { tableVersionLabel } from '../../src/ui/table-labels.js';

const lanes = ['try-deck', 'practice-encounter', 'build-route'];
const forge = 'minigame/forge-overheat/v1';
const dig = 'minigame/dwarven-vein-dig/v2';
const catalogIds = [forge, P1, dig];
const noXP = value => assert.doesNotMatch(value, /\bXP\b|经验/);
const withCup = (pool, cup = P2) => ({ ...pool, event: [...pool.event, cup].sort() });
const cupsIn = pool => pool.event.filter(isCupPrintingId);
const snapshot = value => structuredClone(value);

// The draft itself is the materialized creation default; restoring never re-derives it.
test('every new draft defaults to Pantheon Cup and never inherits another draft choice', () => {
  assert.equal(DEFAULT_CUP_GAME_ID, G2c);
  assert.equal(DEFAULT_ENCOUNTER_PRESET_ID, 'f21-3');
  const drafts = createLaneDrafts();
  assert.deepEqual(Object.keys(drafts), lanes);
  for (const lane of lanes) {
    assert.equal(drafts[lane].cupGameId, G2c);
    const start = projectStart(drafts[lane]);
    assert.deepEqual([start.cupGameId, start.schema, start.rules], [G2c, 'custom/5', 'sandbox-deal/2']);
    assert.equal(poolCupPrintingId(start.pool), null);
    assert.equal(poolCupPrintingId(drafts[lane].pool), null);
  }
  setCupVersion(drafts['build-route'], G1c);
  const fresh = createLaneDrafts();
  for (const lane of lanes) {
    assert.equal(fresh[lane].cupGameId, G2c);
    assert.equal(poolCupPrintingId(fresh[lane].pool), null);
  }
});

test('creation-boundary toggle swaps only the single cup ticket and keeps canonical order', () => {
  const base = initialPool();
  const pool = withCup({ ...base, event: [...base.event, forge].sort() }, P2);
  const before = snapshot(pool);
  const classic = applyCupVersion(pool, G1c);
  assert.notEqual(classic, pool);
  assert.deepEqual(classic.event, before.event.map(id => id === P2 ? P1 : id).sort());
  assert.equal(classic.event.length, before.event.length);
  assert.deepEqual(classic.event, [...classic.event].sort());
  for (const kind of ['normal', 'elite', 'boss']) assert.deepEqual(classic[kind], before[kind]);
  assert.deepEqual(pool, before);
  assert.deepEqual(applyCupVersion(classic, G2c).event, before.event);
  // The catalog keeps its exact [Forge1, Cup1, Dig2] reference order; only the
  // projected array maps the cup slot.
  assert.ok(Object.isFrozen(MINIGAME_PRINTINGS));
  assert.deepEqual(MINIGAME_PRINTINGS.map(printing => printing.id), catalogIds);
  const projected = minigamePrintingsFor(G2c);
  assert.deepEqual(projected.map(printing => printing.id), [forge, P2, dig]);
  assert.equal(projected[0], MINIGAME_PRINTINGS[0]);
  assert.equal(projected[1], encounterPrinting(P2));
  assert.equal(projected[2], MINIGAME_PRINTINGS[2]);
  assert.deepEqual(minigamePrintingsFor(G1c).map(printing => printing.id), catalogIds);
  assert.deepEqual(MINIGAME_PRINTINGS.map(printing => printing.id), catalogIds);
});

test('cup-free pools, including every F24-F29 preset, never gain a cup', () => {
  assert.equal(poolCupPrintingId(initialPool()), null);
  const counts = Object.fromEntries(ENCOUNTER_KINDS.map(kind => [kind, initialPool()[kind].length]));
  for (const cupGameId of [G1c, G2c]) {
    const next = applyCupVersion(initialPool(), cupGameId);
    assert.equal(poolCupPrintingId(next), null);
    assert.deepEqual(next.event, [...initialPool().event].sort());
    assert.deepEqual(Object.fromEntries(ENCOUNTER_KINDS.map(kind => [kind, next[kind].length])), counts);
  }
  for (const preset of FLOOR_PRESETS) {
    assert.equal(preset.printingIds.some(isCupPrintingId), false, preset.id);
    const next = applyCupVersion(applyPreset(initialPool(), preset.id), G1c);
    assert.equal(poolCupPrintingId(next), null, preset.id);
  }
  for (const id of ['act2:f24', 'act2:f25', 'act2:f26', 'act3:f27', 'act3:f28', 'act3:f29']) {
    const preset = FLOOR_PRESETS.find(entry => entry.id === id);
    assert.ok(preset, id);
    assert.equal(poolCupPrintingId(applyCupVersion(applyPreset(initialPool(), id), G1c)), null, id);
  }
  const draft = newDraft('build-route');
  setCupVersion(draft, G1c);
  assert.equal(poolCupPrintingId(draft.pool), null);
  assert.equal(projectStart(draft).canStart, true);
});

test('union, reset and undo preserve the single-cup invariant', () => {
  const base = withCup(initialPool(), P2);
  const union = applyPreset(base, 'act2:f24', true);
  assert.deepEqual(cupsIn(union), [P2]);
  assert.equal(union.event.length >= base.event.length, true);
  const reset = applyPreset(base, 'act3:f29');
  assert.deepEqual(cupsIn(reset), []);
  assert.equal(poolCupPrintingId(applyCupVersion(reset, G1c)), null);
  const classic = applyCupVersion(union, G1c);
  assert.deepEqual(cupsIn(classic), [P1]);
  assert.deepEqual(applyCupVersion(classic, G2c).event, union.event);
  const removed = { ...union, event: union.event.filter(id => id !== P2) };
  assert.equal(poolCupPrintingId(applyCupVersion(removed, G1c)), null);
  const draft = newDraft('try-deck');
  draft.pool = withCup(draft.pool, P2);
  setCupVersion(draft, G1c);
  assert.deepEqual(cupsIn(draft.pool), [P1]);
  assert.equal(projectStart(draft).canStart, true);
  draft.pool = applyPreset(draft.pool, 'act2:f24');
  assert.equal(poolCupPrintingId(draft.pool), null);
  assert.equal(draft.cupGameId, G1c);
  assert.equal(projectStart(draft).canStart, true);
});

test('projectStart materializes custom/5 or custom/6 with the explicit cup identity', () => {
  for (const lane of ['try-deck', 'build-route']) {
    const draft = newDraft(lane);
    for (const cupGameId of [G1c, G2c]) {
      setCupVersion(draft, cupGameId);
      const start = projectStart(draft);
      assert.deepEqual([start.schema, start.rules, start.cupGameId], ['custom/5', 'sandbox-deal/2', cupGameId]);
      const run = createCustomRun({ runId: 'run1', heroId: start.hero, seed: 7, pool: start.pool, lab: start.lab,
        schema: start.schema, rules: start.rules, cupGameId: start.cupGameId },
      { instantPlaytest: start.instantPlaytest });
      assert.equal(isSandboxV2(run), true);
      assert.equal(isMix(run), false);
      assert.equal(run.cupGameId, cupGameId);
    }
    draft.mix.enabled = true;
    const mixed = projectStart(draft);
    assert.deepEqual([mixed.schema, mixed.rules], ['custom/6', 'sandbox-job-mix/2']);
    const run = createCustomRun({ runId: 'run2', heroId: mixed.hero, seed: 7, pool: mixed.pool, lab: mixed.lab,
      schema: mixed.schema, rules: mixed.rules, cupGameId: mixed.cupGameId, jobCatalog: 'traveler-jobs/1',
      loot: { jobIds: mixed.mix.jobIds, includeLocal: mixed.mix.includeLocal } });
    assert.equal(isMix(run), true);
    assert.equal(isSandboxV2(run), true);
  }
});

test('instant playtest follows the selected cup version end to end', () => {
  const draft = newDraft('practice-encounter');
  assert.equal(draft.printingId, forge);
  const create = start => createCustomRun({ runId: 'practice', heroId: start.hero, seed: 3, pool: start.pool, lab: start.lab,
    schema: start.schema, rules: start.rules, cupGameId: start.cupGameId }, { instantPlaytest: start.instantPlaytest });
  draft.printingId = P2;
  let start = projectStart(draft);
  assert.deepEqual([start.cupGameId, start.pool.event], [G2c, [P2]]);
  let run = create(start);
  assert.deepEqual([run.scene.gameId, isInstantPlaytest(run)], [G2c, true]);
  setCupVersion(draft, G1c);
  assert.equal(draft.printingId, P1);
  start = projectStart(draft);
  assert.deepEqual([start.cupGameId, start.pool.event], [G1c, [P1]]);
  assert.equal(create(start).scene.gameId, G1c);
  draft.printingId = forge;
  start = projectStart(draft);
  assert.equal(start.cupGameId, G1c);
  run = create(start);
  assert.deepEqual([run.cupGameId, isInstantPlaytest(run)], [G1c, true]);
  draft.printingId = P2;
  const refused = projectStart(draft);
  assert.equal(refused.canStart, false);
  assert.ok(refused.disabledReason.en && refused.disabledReason['zh-CN']);
});

test('projected printings and pool details describe the selected cup version', () => {
  const cases = [[G2c, P2, [/Tarot|塔罗/]], [G1c, P1, [/Classic five-cup rules/, /旧版五杯玩法/]]];
  for (const [gameId, printingId, evidence] of cases) {
    const printings = minigamePrintingsFor(gameId);
    assert.equal(printings[1].id, printingId);
    assert.equal(printings[1].gameId, gameId);
    for (const locale of ['en', 'zh-CN']) {
      const details = encounterDetails(printings[1], locale);
      const pattern = evidence[locale === 'en' ? 0 : 1] ?? evidence[0];
      assert.match(details, pattern, `${gameId} ${locale}`);
    }
    const pool = withCup(initialPool(), printingId);
    assert.equal(poolCupPrintingId(pool), printingId);
    assert.equal(encounterPrinting(poolCupPrintingId(pool)).gameId, gameId);
  }
});

test('creation-boundary selector renders bilingual labels with Pantheon checked by default', () => {
  assert.deepEqual(cupVersionOptions('en').map(option => option.gameId), [G2c, G1c]);
  assert.equal(cupVersionOptions('en')[0].name, tableVersionLabel(G2c, 'en'));
  assert.equal(cupVersionOptions('en')[1].name, tableVersionLabel(G1c, 'en'));
  assert.deepEqual(cupVersionOptions('zh-CN').map(option => option.name), ['诸神酒桌', '递杯旧玩法']);
  assert.equal(cupVersionOptions('zh-CN')[0].badge, '默认 · 3 杯');
  assert.equal(cupVersionOptions('zh-CN')[1].badge, '旧版 · 5 杯');
  for (const locale of ['en', 'zh-CN']) {
    const html = cupVersionPicker(G2c, locale);
    assert.match(html, /data-cup-version-picker/);
    assert.equal((html.match(/type="radio"/g) ?? []).length, 2);
    for (const option of cupVersionOptions(locale)) {
      assert.ok(html.includes(option.name) && html.includes(option.blurb));
      noXP(option.name + option.badge + option.blurb);
    }
    assert.match(html, new RegExp(`data-cup-version="${G2c}" value="${G2c}" checked`));
    assert.doesNotMatch(html, new RegExp(`data-cup-version="${G1c}" value="${G1c}" checked`));
    assert.match(cupVersionPicker(G1c, locale), new RegExp(`data-cup-version="${G1c}" value="${G1c}" checked`));
  }
  assert.match(cupVersionPicker(undefined, 'en'), new RegExp(`data-cup-version="${G2c}" value="${G2c}" checked`));
  assert.match(cupVersionPicker('other', 'en'), new RegExp(`data-cup-version="${G2c}" value="${G2c}" checked`));
});

test('projections refuse double cups, double mines, duplicates, wrong kinds and hidden tickets', () => {
  const base = initialPool();
  const normal = base.normal[0];
  const cases = [
    ['cups', { ...base, event: [...base.event, P2, P1].sort() }],
    ['mines', { ...base, event: [...base.event, LEGACY_DIG_PRINTING, SABOTEUR_DIG_PRINTING].sort() }],
    ['duplicate', { ...base, normal: [...base.normal, normal] }],
    ['ticket', { ...base, elite: ['era/missing-printing'] }],
    ['ticket', { ...base, normal: [P1] }],
    ['pool', { ...base, extra: [] }],
  ];
  const draft = newDraft('build-route');
  for (const [issue, pool] of cases) {
    assert.equal(poolCupIssue(pool), issue);
    draft.pool = pool;
    const start = projectStart(draft);
    assert.equal(start.canStart, false, issue);
    assert.ok(start.disabledReason.en && start.disabledReason['zh-CN']);
    assert.throws(() => applyCupVersion(pool, G1c), { name: 'TypeError', message: 'cupVersionConflict' });
  }
  const hidden = Object.defineProperty([P2], 0, { enumerable: false, value: P2 });
  assert.equal(poolCupIssue({ ...base, event: hidden }), 'ticket');
  const accessor = Object.defineProperty([P2], 0, { enumerable: true, get() { assert.fail('ticket getter invoked'); } });
  assert.equal(poolCupIssue({ ...base, event: accessor }), 'ticket');
  assert.throws(() => applyCupVersion({ ...base, event: accessor }, G1c), { name: 'TypeError', message: 'cupVersionConflict' });
  const mismatch = withCup(base, P1);
  draft.pool = mismatch;
  draft.cupGameId = G2c;
  const start = projectStart(draft);
  assert.equal(start.canStart, false);
  assert.ok(start.disabledReason.en && start.disabledReason['zh-CN']);
  assert.throws(() => setCupVersion(newDraft('build-route'), 'kiln-cup-duel/3'), { name: 'TypeError', message: 'cupVersionConflict' });
  assert.throws(() => applyCupVersion(initialPool(), P2), { name: 'TypeError', message: 'cupVersionConflict' });
});

test('projection is read-only and never mutates a draft, locale or frozen catalog', () => {
  const draft = newDraft('build-route');
  draft.pool = withCup(draft.pool, P2);
  const before = snapshot(draft);
  for (const locale of ['en', 'zh', 'en']) {
    const start = projectStart(draft);
    assert.equal(start.cupGameId, G2c);
    assert.deepEqual(draft, before);
    noXP(cupVersionPicker(start.cupGameId, locale));
  }
  setCupVersion(draft, G1c);
  const changed = snapshot(draft);
  for (const slot of [{ state: { scene: { kind: 'map' } } }, { recovery: true }, { failed: true }]) {
    projectStart(draft, slot);
    assert.deepEqual(draft, changed);
  }
  assert.equal(draft.cupGameId, G1c);
  assert.deepEqual(cupsIn(draft.pool), [P1]);
  assert.deepEqual(MINIGAME_PRINTINGS.map(printing => printing.id), catalogIds);
  assert.deepEqual(cupVersionOptions('en').map(option => option.printingId), [P2, P1]);
});
