import assert from 'node:assert/strict';
import test from 'node:test';
import { dealSandbox, sandboxPoolFromPreset } from '../../src/engine/sandbox-deal.js';
import { labExtraCards, makeLabDraft, makeLabShop, sandboxLabLootRng } from '../../src/engine/lab-run-policy.js';
import { createRng } from '../../src/engine/rng.js';
import { ENCOUNTER_CATALOG, resolveEncounterPrinting } from '../../src/worlds/encounter-catalog.js';
import { LAB_CATALOG_VERSION } from '../../src/worlds/lab-catalog.js';
import { bossPrintings, poolFor, verdict } from '../fixtures/sandbox-policy.js';

const original = sandboxPoolFromPreset('f21-1');
const late = sandboxPoolFromPreset('act3:f29');
const rows = deal => deal.internal.rows;
const ids = (deal, kind) => deal.internal.nodes.filter(n => n.type === kind).map(n => n.card.id);
const set = values => new Set(values);

test('200 seeds × 6 event counts: correct rows, bags, actual columns and face-unique hidden doors', () => {
  const events = [...original.event, ...late.event];
  for (let seed = 0; seed < 200; seed++) for (let n = 0; n <= 5; n++) {
    const pool = poolFor(undefined, {
      normal: n % 2 ? original.normal : poolFor().normal,
      elite: n % 2 ? [...original.elite, ...late.elite] : [],
      event: events.slice(0, n),
    });
    const deal = dealSandbox(pool, seed);
    assert.equal(rows(deal).length, 11);
    assert.deepEqual(rows(deal).map(row => row[0].type),
      ['normal', 'normal', n ? 'event' : 'move', 'shop', 'normal', n >= 2 ? 'event' : 'move',
        'normal', 'rest', 'normal', 'rest', 'endpoint']);
    assert.deepEqual([rows(deal)[2].length, rows(deal)[5].length], [n >= 3 ? 2 : 1, n >= 4 ? 2 : 1]);
    for (const i of [1, 6]) assert.deepEqual(rows(deal)[i].map(node => node.col), n % 2 ? [0, 1] : [0]);
    const doors = deal.internal.nodes.filter(node => node.type === 'event');
    assert.equal(doors.length, Math.min(n, 4));
    assert.equal(set(doors.map(node => node.card.faceId)).size, doors.length);
    assert.ok(deal.playerVisible.nodes.filter(node => node.type === 'event').every(node => !Object.hasOwn(node, 'card') && node.title.en === '?'));
    for (const node of deal.internal.nodes) assert.deepEqual(node.next, rows(deal)[node.r]?.map(next => next.id) ?? []);
    for (const [kind, count] of [['normal', 5], ['elite', n % 2 ? 2 : 0]]) {
      const entries = ids(deal, kind);
      assert.equal(entries.length, count);
      assert.ok(entries.every(id => pool[kind].includes(id)));
      for (let i = 0; i < count; i += pool[kind].length) {
        const cycle = entries.slice(i, i + pool[kind].length);
        assert.equal(set(cycle).size, cycle.length);
      }
    }
    if (n === 4) {
      const named = name => doors.find(node => resolveEncounterPrinting(node.card).id === name).r;
      assert.notEqual(named('two-wanderers'), named('monument-of-patches'));
    }
  }
});

test('one ticket per face, selected printing custody in every bag and boss', () => {
  const marsh = bossPrintings.filter(p => p.source.worldId === 'marsh');
  const other = bossPrintings.find(p => p.source.sourcePackId === 'f21-3');
  const many = poolFor(undefined, { boss: [...marsh.map(p => p.id), other.id] });
  const only = poolFor(undefined, { boss: [marsh[3].id, other.id] });
  const marshNormals = ENCOUNTER_CATALOG.printings.filter(p => p.kind === 'normal' && p.source.worldId === 'marsh');
  const normalOne = [marshNormals[3].id, ...original.normal];
  const normalMany = [...marshNormals.filter(p => p.faceId === marshNormals[3].faceId).map(p => p.id), ...original.normal];
  let marshVotes = 0;
  const sources = new Set();
  for (let seed = 0; seed < 200; seed++) {
    const a = dealSandbox({ ...many, normal: normalMany }, seed);
    const b = dealSandbox({ ...only, normal: normalOne }, seed);
    assert.equal(a.boss.faceId, b.boss.faceId);
    assert.deepEqual(a.internal.nodes.filter(n => n.type === 'normal').map(n => n.card.faceId),
      b.internal.nodes.filter(n => n.type === 'normal').map(n => n.card.faceId));
    assert.ok(only.boss.includes(b.boss.id));
    assert.ok(b.internal.nodes.filter(n => n.type === 'normal').every(n => normalOne.includes(n.card.id)));
    if (a.boss.source.worldId === 'marsh') { marshVotes++; sources.add(a.boss.id); }
  }
  assert.ok(marshVotes >= 80 && marshVotes <= 120, marshVotes);
  assert.equal(sources.size, marsh.length);
});

test('unrelated pool changes isolate deal domains and Lab payout slots (200 seeds)', () => {
  const pool = { ...late, boss: [...late.boss, ...original.boss], normal: [...late.normal, ...original.normal] };
  const lab = labExtraCards(verdict.mechanicIds);
  for (let seed = 0; seed < 200; seed++) {
    const full = dealSandbox(pool, seed);
    const noEvents = dealSandbox({ ...pool, event: [] }, seed);
    const noElites = dealSandbox({ ...pool, elite: [] }, seed);
    assert.deepEqual(full.contract, noEvents.contract);
    assert.equal(full.boss.id, noEvents.boss.id);
    assert.deepEqual(ids(full, 'normal'), ids(noEvents, 'normal'));
    assert.deepEqual(ids(full, 'elite'), ids(noEvents, 'elite'));
    assert.deepEqual(ids(full, 'event'), ids(noElites, 'event'));
    assert.deepEqual(ids(full, 'normal'), ids(noElites, 'normal'));
    const a = { schema: 'custom/3', seed, pool, labCatalog: LAB_CATALOG_VERSION, lab: verdict };
    const b = { ...a, pool: noEvents.pool, lab: { ...verdict, openingSamples: false, curseStress: false } };
    assert.deepEqual(makeLabShop(a, lab), makeLabShop(b, lab));
    for (const n of full.internal.nodes.filter(n => ['normal', 'elite', 'endpoint'].includes(n.type))) {
      assert.deepEqual(makeLabDraft(a, n, lab), makeLabDraft(b, n, lab));
    }
    const tag = ['sandbox-lab-loot/1', seed, a.labCatalog, verdict.mechanicIds, 'draft', 2, 1, 0];
    assert.deepEqual(sandboxLabLootRng(...tag.slice(1)).serialize(), createRng(JSON.stringify(tag)).serialize());
  }
});
