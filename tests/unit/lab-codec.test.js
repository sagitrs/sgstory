import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCustomRun, customCommands, dispatchCustom, formatLabSummary, summarizeLabRun } from '../../src/engine/custom-run.js';
import { deserializeCustom, isCustomSuccessor, serializeCustom } from '../../src/engine/custom-serialize.js';
import { customCodec, readCustomSlot } from '../../src/ui/custom-storage.js';
import { labPolicy, subsets } from '../fixtures/lab-policy.js';

const lab = (mechanicIds = ['cadence', 'verdict', 'margins'], openingSamples = true, curseStress = true) =>
  ({ mechanicIds, openingSamples, curseStress });
const open = state => dispatchCustom(state, ['node', 1, 0]);

test('omitted Lab and an empty selection share the exact custom/1 bytes and cold Era replay', () => {
  const prior = open(createCustomRun());
  const off = open(createCustomRun({ lab: lab([]) }));
  const bytes = '{"schema":"custom/1","rules":"custom-deal/1","catalog":"floor-pack/1","runId":"custom","heroId":"warrior","seed":0,"packIds":["f21-3"],"revision":1,"commands":[["node",1,0]]}';
  assert.equal(serializeCustom(prior), bytes);
  assert.equal(serializeCustom(off), bytes);
  assert.deepEqual(deserializeCustom(bytes, { cache: false }), prior);
  assert.equal(Object.hasOwn(off.scene, 'tower'), false);
  assert.equal(Object.hasOwn(off, 'lab'), false);
});

test('all 28 Lab configurations cold replay a combat prefix and write only config and commands', () => {
  for (const mechanicIds of subsets) for (const openingSamples of [false, true]) for (const curseStress of [false, true]) {
    const selection = lab(mechanicIds, openingSamples, curseStress);
    let state = open(createCustomRun({ seed: 13, lab: { ...selection, mechanicIds: [...mechanicIds].reverse() } }));
    for (let i = 0; i < 8 && state.scene.kind === 'fight'; i++) state = dispatchCustom(state, labPolicy(state));
    const bytes = serializeCustom(state);
    const wire = JSON.parse(bytes);
    assert.deepEqual(Object.keys(wire), ['schema', 'rules', 'catalog', 'labCatalog', 'runId', 'heroId', 'seed', 'packIds', 'lab', 'revision', 'commands']);
    assert.deepEqual(wire.lab, selection);
    assert.deepEqual([wire.schema, wire.rules, wire.catalog, wire.labCatalog], ['custom/2', 'custom-lab/1', 'floor-pack/1', 'lab-cards/1']);
    assert.deepEqual(wire.commands, customCommands(state));
    assert.deepEqual(deserializeCustom(bytes, { cache: false }), state);
    assert.equal(serializeCustom(deserializeCustom(bytes)), bytes);
  }
});

test('exact-prefix caching and successor checks isolate all Lab config dimensions', () => {
  const base = { seed: 13, runId: 'ident', packIds: ['f21-3'], heroId: 'warrior', lab: lab() };
  const left = open(createCustomRun(base));
  const extended = dispatchCustom(left, ['end']);
  const snapshot = serializeCustom(left);
  assert.strictEqual(deserializeCustom(snapshot), left);
  assert.ok(isCustomSuccessor(left, extended));
  for (const delta of [{ seed: 14 }, { runId: 'other' }, { heroId: 'rogue' }, { packIds: ['f21-1'] },
    { lab: lab(['verdict']) }, { lab: lab(undefined, false) }, { lab: lab(undefined, true, false) }, { lab: undefined }]) {
    const other = { ...JSON.parse(snapshot), ...delta };
    if (delta.lab === undefined && Object.hasOwn(delta, 'lab')) {
      Object.assign(other, { schema: 'custom/1', rules: 'custom-deal/1' });
      delete other.lab;
      delete other.labCatalog;
    }
    const branch = deserializeCustom(JSON.stringify(other));
    assert.notStrictEqual(branch, left);
    assert.deepEqual(branch, deserializeCustom(JSON.stringify(other), { cache: false }));
    assert.ok(!isCustomSuccessor(left, dispatchCustom(branch, ['end'])));
  }
  // Same config but different object key order still describes the same prefix.
  const reordered = JSON.parse(serializeCustom(left));
  const { mechanicIds, openingSamples, curseStress } = reordered.lab;
  reordered.lab = { curseStress, mechanicIds, openingSamples };
  assert.strictEqual(deserializeCustom(JSON.stringify(reordered)), left);
});

test('Lab codec rejects unknown versions, invalid canonical config and forged data without rewriting raw bytes', () => {
  const original = serializeCustom(open(createCustomRun({ lab: lab() })));
  const mutations = [
    ...['schema', 'rules', 'catalog', 'labCatalog'].map(field => wire => { wire[field] = 'future/9'; }),
    wire => { wire.lab.mechanicIds.reverse(); }, wire => { wire.lab.mechanicIds = ['cadence', 'cadence']; },
    wire => { wire.lab.mechanicIds = []; }, wire => { wire.lab.mechanicIds = ['other']; }, wire => { wire.packIds = ['f21-3', 'f21-0']; },
    wire => { wire.lab.openingSamples = 1; }, wire => { wire.lab.curseStress = 'false'; }, wire => { wire.lab.cards = []; },
    wire => { delete wire.lab.curseStress; }, wire => { delete wire.labCatalog; }, wire => { wire.deck = []; },
    wire => { wire.cardStats = {}; }, wire => { wire.fightCount = 1; }, wire => { wire.revision++; },
    wire => { wire.commands.push(['play', 'injected', null]); wire.revision++; },
  ];
  for (const mutate of mutations) {
    const wire = JSON.parse(original);
    mutate(wire);
    const snapshot = JSON.stringify(wire);
    const raw = JSON.stringify({ revision: '1-2-3-4', snapshot });
    assert.throws(() => deserializeCustom(snapshot), TypeError);
    assert.deepEqual(customCodec.decode(raw), { run: { state: null, recovery: true } });
    assert.deepEqual(readCustomSlot({ getItem: () => raw }), { raw, run: { state: null, recovery: true } });
  }
});

test('decision summary is pure and derives the same observed plays and signatures after cold replay', () => {
  let state = open(createCustomRun({ seed: 0, lab: lab() }));
  for (const [id, target] of [['lm-edge', 'enemy-1'], ['lv-writ', 'enemy-1'], ['lc-last-beat', null]]) {
    state = dispatchCustom(state, ['play', state.scene.combat.hand.find(card => card.cardId === id).id, target]);
  }
  state = dispatchCustom(state, ['end']);
  const original = serializeCustom(state);
  const summary = summarizeLabRun(state);
  assert.deepEqual(summary.cardStats, { 'lm-edge': { plays: 1, triggers: { edgeBonus: 1 } },
    'lv-writ': { plays: 1, triggers: { doomApplied: 1, doomPoints: 8, doomExecutes: 1 } }, 'lc-last-beat': { plays: 1, triggers: { finale: 1 } },
    'lc-missed-beat': { plays: 0, triggers: { avoided: 1 } } });
  assert.deepEqual(summary, summarizeLabRun(deserializeCustom(original, { cache: false })));
  assert.equal(serializeCustom(state), original);
  assert.match(formatLabSummary(summary), /Last Beat — Plays: 1; finale: 1/);
  assert.match(formatLabSummary(summary, 'zh-CN'), /落拍 — 打出: 1/);
});
