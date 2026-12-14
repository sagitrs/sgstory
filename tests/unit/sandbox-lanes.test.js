import assert from 'node:assert/strict';
import test from 'node:test';
import { G1c, G2c, P1, cupPairForPrintingId, isCupPrintingId } from '../../src/engine/cup-version.js';
import { createCustomRun, isInstantPlaytest, isSandboxV2 } from '../../src/engine/custom-run.js';
import { encounterEndpoint, encounterPrinting } from '../../src/worlds/encounter-catalog.js';
import { DEFAULT_ENCOUNTER_PRESET_ID } from '../../src/worlds/encounter-presets.js';
import { LEGACY_DIG_PRINTING, MINIGAME_PRINTINGS } from '../../src/worlds/minigame-printings.js';
import { SANDBOX_LANES, createLaneDrafts, newDraft, projectStart } from '../../src/ui/sandbox-lanes.js';
import { endpointTargetName, sandboxText, sandboxTranslator } from '../../src/ui/sandbox-pool-copy.js';
import { encounterDetails, initialPool } from '../../src/ui/sandbox-pool-view.js';

const deck = 'try-deck', practice = 'practice-encounter', route = 'build-route';
const forge = 'minigame/forge-overheat/v1';
const lanes = [deck, practice, route];

test('ordered lane labels and compact examples at 350px or 125% zoom', () => {
  assert.deepEqual(SANDBOX_LANES.map(entry => entry.id), lanes);
  const labels = locale => SANDBOX_LANES.map(({ title, example, shortExample }) =>
    [title, example, shortExample].map(label => sandboxText(label, locale)));
  assert.deepEqual(labels('zh'), [
    ['试一套牌', '战士起手', '战士'],
    ['练一场遭遇', '炉温淬火', '炉温淬火'],
    ['自建路线', '炉口', '炉口'],
  ]);
  assert.deepEqual(labels('en'), [
    ['Try a deck', 'Warrior starter', 'Warrior'],
    ['Practice an encounter', 'Forge Overheat', 'Forge Overheat'],
    ['Build a route', 'Kiln Mouth', 'Kiln Mouth'],
  ]);
  assert.throws(() => newDraft('unknown'), RangeError);
});

test('exact defaults feed the real creator for both maps and the Forge table', () => {
  assert.equal(DEFAULT_ENCOUNTER_PRESET_ID, 'f21-3');
  const drafts = createLaneDrafts();
  assert.deepEqual(Object.keys(drafts), lanes);
  for (const lane of lanes) {
    const hero = lane === route ? 'rogue' : 'warrior';
    const instantPlaytest = lane === practice;
    const pool = instantPlaytest ? { normal: [], elite: [], event: [forge], boss: [] } : initialPool();
    const lab = { mechanicIds: [], openingSamples: false, curseStress: false };
    const start = projectStart(drafts[lane]);
    assert.deepEqual(start, {
      lane, hero, seedText: '', pool, lab,
      mix: { enabled: false, jobIds: ['rogue', 'warrior'], includeLocal: true },
      printingId: instantPlaytest ? forge : null, instantPlaytest,
      cupGameId: G2c, schema: 'custom/5', rules: 'sandbox-deal/2',
      needsReplaceConfirm: false, canStart: true, disabledReason: null,
    });
    const run = createCustomRun({ heroId: start.hero, seed: 42, pool: start.pool, lab: start.lab,
      schema: start.schema, rules: start.rules, cupGameId: start.cupGameId },
    { instantPlaytest: start.instantPlaytest });
    assert.equal(isSandboxV2(run), true);
    assert.equal(run.cupGameId, G2c);
    assert.equal(run.heroId, hero);
    assert.equal(isInstantPlaytest(run), instantPlaytest);
    assert.equal(run.scene.kind, instantPlaytest ? 'minigame' : 'map');
    assert.deepEqual(run.pool, pool);
  }
});

test('mount drafts retain independent edits across repeated projections and locale switches', () => {
  const drafts = createLaneDrafts(), original = createLaneDrafts();
  const draft = drafts[deck];
  const before = projectStart(draft);
  draft.hero = 'rogue';
  draft.seedText = 'edited';
  draft.lab.mechanicIds.push('test');
  draft.lab.openingSamples = true;
  draft.mix.enabled = true;
  draft.mix.jobIds.pop();
  for (const ids of Object.values(draft.pool)) ids.pop();
  const edited = structuredClone(draft);
  for (const locale of ['en', 'zh', 'en']) {
    for (const lane of [practice, route, deck]) {
      const start = projectStart(drafts[lane]);
      if (start.disabledReason) assert.ok(sandboxText(start.disabledReason, locale));
      assert.deepEqual(drafts[lane], lane === deck ? edited : original[lane]);
    }
  }
  assert.deepEqual(before, projectStart(original[deck]));
  assert.deepEqual(createLaneDrafts(), original);
  assert.throws(() => { before.hero = 'rogue'; }, TypeError);
  assert.throws(() => before.pool.normal.pop(), TypeError);
  assert.throws(() => before.lab.mechanicIds.push('x'), TypeError);
  assert.throws(() => before.mix.jobIds.pop(), TypeError);
});

test('pool refusals stay local and an empty event list still permits regular play', () => {
  for (const lane of [deck, route]) {
    const drafts = createLaneDrafts(), draft = drafts[lane];
    draft.pool.event = [];
    assert.equal(projectStart(draft).canStart, true);
    for (const [missing, key] of [[['normal'], 'needNormal'], [['boss'], 'needBoss'], [['normal', 'boss'], 'needBoth']]) {
      draft.pool = structuredClone(initialPool());
      for (const kind of missing) draft.pool[kind] = [];
      const start = projectStart(draft);
      assert.equal(start.canStart, false);
      for (const locale of ['zh', 'en']) {
        assert.equal(sandboxText(start.disabledReason, locale), sandboxTranslator(locale)(key));
      }
      for (const other of lanes.filter(id => id !== lane)) assert.equal(projectStart(drafts[other]).canStart, true);
    }
  }
});

test('practice uses only current playtest printings, independent of regular pool requirements', () => {
  const drafts = createLaneDrafts(), draft = drafts[practice];
  draft.pool.normal = draft.pool.boss = [];
  for (const { id } of MINIGAME_PRINTINGS) {
    draft.printingId = id;
    draft.cupGameId = isCupPrintingId(id) ? cupPairForPrintingId(id).gameId : G2c;
    const start = projectStart(draft);
    assert.equal(start.canStart, true, id);
    assert.equal(start.cupGameId, draft.cupGameId);
    assert.deepEqual(start.pool, { normal: [], elite: [], event: [id], boss: [] });
  }
  // Explicit legacy direct play needs the matching creation-boundary choice.
  draft.cupGameId = G2c;
  draft.printingId = P1;
  const mismatch = projectStart(draft);
  assert.equal(mismatch.canStart, false);
  assert.ok(mismatch.disabledReason.en && mismatch.disabledReason['zh-CN']);
  draft.cupGameId = G1c;
  assert.equal(projectStart(draft).canStart, true);
  draft.cupGameId = G2c;
  draft.pool = structuredClone(initialPool());
  for (const id of [null, '', 'missing', LEGACY_DIG_PRINTING, draft.pool.elite[0], draft.pool.event[0]]) {
    draft.printingId = id;
    const start = projectStart(draft);
    assert.equal(start.canStart, false);
    assert.ok(start.disabledReason.en);
    assert.equal(projectStart(drafts[deck]).canStart, true);
    assert.equal(projectStart(drafts[route]).canStart, true);
  }
});

test('every lane checks enabled mix without blocking the others', () => {
  for (const lane of lanes) {
    const drafts = createLaneDrafts(), draft = drafts[lane];
    draft.mix.jobIds = [];
    assert.equal(projectStart(draft).canStart, true);
    draft.mix.enabled = true;
    const start = projectStart(draft);
    assert.equal(start.canStart, false);
    assert.equal(start.disabledReason.en, sandboxTranslator('en')('needJob'));
    for (const other of lanes.filter(id => id !== lane)) assert.equal(projectStart(drafts[other]).canStart, true);
    draft.mix.jobIds.push('warrior');
    assert.equal(projectStart(draft).canStart, true);
  }
});

test('all shortcuts require confirmation for occupied or recovering slots and refuse failed storage', () => {
  for (const lane of lanes) {
    const draft = newDraft(lane);
    for (const slot of [{ state: { scene: { kind: 'map' } } }, { state: { scene: { kind: 'result' } } }, { recovery: true }]) {
      const start = projectStart(draft, slot);
      assert.equal(start.needsReplaceConfirm, true);
      assert.equal(start.canStart, true);
      assert.equal(projectStart(draft, { ...slot, failed: true }).canStart, false);
    }
    const unavailable = projectStart(draft, { failed: true });
    assert.equal(unavailable.canStart, false);
    assert.match(unavailable.disabledReason.en, /Storage unavailable/);
    assert.match(unavailable.disabledReason['zh-CN'], /存档不可用/);
  }
});

test('seed text stays unresolved through previews and replacement prompts', () => {
  for (const draft of Object.values(createLaneDrafts())) {
    for (const seedText of ['', '0', '42', '-1', '9007199254740992', '  炉口 test  ']) {
      draft.seedText = seedText;
      assert.equal(projectStart(draft).seedText, seedText);
      assert.equal(projectStart(draft, { recovery: true }).seedText, seedText);
    }
  }
});

test('regular projections preserve both endpoint targets for the existing name resolver', () => {
  for (const lane of [deck, route]) {
    const printing = encounterPrinting(projectStart(newDraft(lane)).pool.boss[0]);
    for (const locale of ['zh', 'en']) {
      const details = encounterDetails(printing, locale);
      const names = encounterEndpoint(printing).targets.map(target => endpointTargetName(target, locale));
      assert.deepEqual(names, locale === 'zh' ? ['活塞巨像', '王冠铁砧'] : ['Piston Colossus', 'Crown Anvil']);
      for (const name of names) assert.ok(details.includes(name));
    }
  }
});
