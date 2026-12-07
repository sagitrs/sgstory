import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { dispatchWorldsV7Session, projectSafeBridge6, sealTowerLedgerPages, serializeWorldsV7Session } from '../../src/engine/tower-serialize.js';
import { deserializeTraveler, serializeTraveler, splitTravelerCarry, TRAVELER_CARRY_CHUNK_LIMIT } from '../../src/engine/traveler-serialize.js';
import { createTraveler, previewJobSwitch, travelerTowerView } from '../../src/engine/traveler-run.js';
import { currentTowerEvent, resolveTowerVerb, towerStock } from '../../src/engine/tower-run.js';
import { towerEnvelopeFor, towerPageKey } from '../../src/ui/tower-storage.js';
import { travelerCarryKey, WORLDS_SAVE_KEY } from '../../src/ui/traveler-storage.js';
import { act, embark, memorySlot, oldAction, scene, select, start, swap, switchCommand, until } from '../fixtures/traveler-policy.js';
import { chisel, embark as embark7, select as select7, start as start7, stamp, toCamp as toCamp7, verb } from '../fixtures/tower-policy.js';

const dir = v => new URL(`../fixtures/worlds-v${v}/`, import.meta.url);
const fixture = (v, file) => readFileSync(new URL(file, dir(v)), 'utf8');
const schema = raw => JSON.parse(JSON.parse(raw).snapshot).schema;
const digest = raw => createHash('sha256').update(raw).digest('hex');
const originalEnvelope = snapshot => `  ${JSON.stringify({ revision: '1-2-3-4', snapshot })}\n`;
const recovery = { state: null, recovery: true };
const stock = s => towerStock(travelerTowerView(s));

function checkBoundary(tower, v8) {
  for (const key of ['campaignId', 'seed', 'revision', 'base', 'stars', 'chronicleLedger', 'districtUses', 'lastReturn',
    'firstPay', 'nextCommissionNo', 'unlockedDepths', 'kilnBranch', 'kilnMode', 'milestones']) assert.deepEqual(v8[key], tower[key], key);
  assert.deepEqual(v8.legacyLedgerHead, tower.ledgerHead);
  assert.deepEqual(v8.coreByJob[tower.heroId], tower.base.core);
  assert.equal(v8.initialJobId, tower.heroId);
  assert.equal(v8.equippedJobId, tower.heroId);
}

async function carryAndVerify(disk, slot, camp) {
  const root = disk.raw;
  const projected = slot.project();
  checkBoundary(camp, projected);
  assert.equal(projected.origin.rootDigest, digest(root));
  const command = switchCommand(projected);
  assert.deepEqual(slot.project(), projected);
  assert.ok(previewJobSwitch(projected, command.jobId).allowed);
  const before = disk.writes.length;
  const expected = slot.dispatch(command);
  assert.equal(disk.raw, root);
  assert.equal(disk.writes.length, before);
  assert.equal(await slot.commit(expected), 'saved');
  const { origin, ledgerHead } = slot.run.state;
  const chunkKeys = Array.from({ length: origin.chunkCount }, (_, i) => travelerCarryKey(origin.rootDigest, i));
  const firstV8Page = towerPageKey(expected.campaignId, camp.ledgerHead.pageCount);
  assert.deepEqual(disk.writes.slice(before), [...chunkKeys, firstV8Page, WORLDS_SAVE_KEY]);
  assert.equal(chunkKeys.map(key => disk.values.get(key)).join(''), root);
  assert.equal(JSON.parse(disk.values.get(firstV8Page)).prevDigest, camp.ledgerHead.headDigest);
  assert.equal(JSON.parse(disk.values.get(firstV8Page)).entries[0].jobId, camp.heroId);
  assert.equal(schema(disk.raw), 'worlds/8');
  assert.equal(ledgerHead.pageCount, camp.ledgerHead.pageCount + 1);
  assert.deepEqual((await disk.open()).run.state, { ...expected, ledgerHead });
  return chunkKeys;
}

test('all 30 legacy v1–v5 fixtures reach the prior writer boundary and carry it exactly once', async t => {
  let count = 0, initiallyUnsafe = 0;
  for (let version = 1; version <= 5; version++) for (const file of readdirSync(dir(version)).sort()) {
    if (!file.endsWith('.json')) continue;
    let disk = memorySlot(originalEnvelope(fixture(version, file)));
    let slot = await disk.open();
    let s = slot.run.state, first = true;
    for (let i = 0; projectSafeBridge6(s).mode !== 'tower'; i++) {
      assert.ok(i < 550, `${version}/${file} failed to reach camp`);
      const command = oldAction(s);
      if (first) {
        initiallyUnsafe++;
        assert.equal(slot.project(), s);
        const writer = slot.dispatch(command);
        assert.equal(writer.mode, 'bridge6');
        assert.deepEqual(writer, dispatchWorldsV7Session(s, command));
        assert.equal(await slot.commit(writer), 'saved', `${version}/${file}: legacy continuation`);
        assert.notEqual(schema(disk.raw), 'worlds/8');
        s = slot.run.state;
        first = false;
      } else s = dispatchWorldsV7Session(s, command);
    }
    if (s !== slot.run.state) {
      // Intermediate legacy operations used the pinned reducer. Start a
      // cold writer with its exact final serialization at the safe boundary.
      disk = memorySlot(towerEnvelopeFor(serializeWorldsV7Session(s)));
      slot = await disk.open();
    }
    const camp = projectSafeBridge6(slot.run.state);
    assert.equal(disk.writes.filter(key => key.includes('.carry8.')).length, 0);
    await carryAndVerify(disk, slot, camp);
    count++;
  }
  assert.equal(count, 30);
  t.diagnostic(`${count} inherited v1–v5 roots; ${initiallyUnsafe} first actions kept on the legacy writer`);
});

test('v6 including paged ledger and unsafe combat/reward/commission continues losslessly', async t => {
  let count = 0, initiallyUnsafe = 0;
  for (const file of readdirSync(dir(6)).sort()) {
    const bytes = fixture(6, file);
    const bundle = file === 'ledger-bundle.json' ? JSON.parse(bytes) : null;
    const disk = memorySlot(bundle?.root ?? towerEnvelopeFor(bytes.trimEnd()));
    for (const [i, page] of (bundle?.pages ?? []).entries()) disk.values.set(towerPageKey(JSON.parse(page).campaignId, i), page);
    const slot = await disk.open();
    assert.ok(slot.run.state, file);
    if (slot.project().mode !== 'traveler') initiallyUnsafe++;
    for (let i = 0; slot.project().mode !== 'traveler'; i++) {
      assert.ok(i < 550, file);
      assert.throws(() => slot.dispatch({ type: 'SWITCH_JOB' }));
      const next = slot.dispatch(oldAction(slot.run.state));
      assert.equal(next.mode, 'bridge6');
      assert.equal(await slot.commit(next), 'saved');
      assert.equal(schema(disk.raw), 'worlds/6');
    }
    await carryAndVerify(disk, slot, projectSafeBridge6(slot.run.state));
    for (const [i, page] of (bundle?.pages ?? []).entries()) {
      const key = towerPageKey(JSON.parse(page).campaignId, i);
      assert.equal(disk.values.get(key), page);
      assert.ok(!disk.writes.includes(key));
    }
    count++;
  }
  assert.equal(count, 8);
  assert.equal(initiallyUnsafe, 3);
  t.diagnostic(`${count} inherited v6 roots; ${initiallyUnsafe} unsafe pinned writer sessions`);
});

test('v7 paged custody/forge ranks and historical job survive cold switch, embark and replay', async () => {
  const camp = toCamp7(embark7(start7(32), 'tower:21', { principal: 99 }), { deliver: true }, s => {
    const { scene, deck, principalLeft, earnedLeft } = s.activeLeg;
    if (scene.kind === 'reward' && scene.draft.includes('thousand-forge-chisel')) return verb('draft', null, 'thousand-forge-chisel');
    const offer = towerStock(s).find(o => o.id === 'thousand-forge-chisel' && !o.sold && !o.unavailable);
    if (offer && offer.price <= principalLeft + earnedLeft) return verb('buy', offer.slot);
    if (scene.kind === 'rest' && chisel(deck)) return verb('rest', null, chisel(deck).id);
    for (const choice of currentTowerEvent(s)?.choices ?? []) {
      if (!choice.effects.some(effect => effect.type === 'remove') || choice.effects.some(effect => effect.type === 'upgrade')) continue;
      const selection = { remove: ['card-1'] }, target = choice.target ?? null;
      if (resolveTowerVerb(s, choice.id, target, selection).allowed) return verb(choice.id, target, selection);
    }
  });
  assert.ok(chisel(camp.base.vaultCards).forgeRank > 0);
  assert.ok(!camp.base.core.some(card => card.id === 'card-1'));
  const { state, sealedPages } = sealTowerLedgerPages(camp, { maxPageBytes: 1400 });
  const disk = memorySlot(towerEnvelopeFor(serializeWorldsV7Session(state, { readPage: (_, i) => JSON.stringify(sealedPages[i]) })));
  for (const page of sealedPages) disk.values.set(towerPageKey(state.campaignId, page.pageIndex), JSON.stringify(page));
  const writer = await disk.open();
  await carryAndVerify(disk, writer, state);
  let cold = await disk.open();
  assert.equal(await cold.commit(cold.dispatch(stamp(cold.run.state, verb('embark', 'tower:22')))), 'saved');
  cold = await disk.open();
  assert.equal(cold.run.state.activeLeg.jobId, 'rogue');
  assert.equal(cold.run.state.ledgerHead.pendingEntries.at(-1).jobId, 'rogue');
  assert.equal(await cold.commit(cold.dispatch(stamp(cold.run.state, verb('recall')))), 'saved');
  assert.equal(await cold.commit(cold.dispatch(switchCommand(cold.run.state, 'warrior'))), 'saved');
  const restored = (await disk.open()).run.state;
  assert.equal(restored.initialJobId, 'warrior');
  assert.deepEqual(restored.base.core, state.base.core);
  assert.deepEqual(restored.base.vaultCards, state.base.vaultCards);
  assert.equal(restored.base.nextId, state.base.nextId + 12);
  for (const page of sealedPages) {
    const key = towerPageKey(state.campaignId, page.pageIndex);
    assert.equal(disk.values.get(key), JSON.stringify(page));
    assert.ok(!disk.writes.includes(key));
  }
});

test('v7 active combat stays v7; a later v8 cold reload preserves unfinished shop stock across job changes', async () => {
  const tower = select7(embark7(start7(3), 'tower:21'));
  const disk = memorySlot(towerEnvelopeFor(serializeWorldsV7Session(tower)));
  const slot = await disk.open();
  assert.equal(slot.project().activeLeg.scene.kind, 'fight');
  assert.equal(await slot.commit(slot.dispatch(oldAction(slot.run.state))), 'saved');
  assert.equal(schema(disk.raw), 'worlds/7');
  assert.equal(await slot.commit(slot.dispatch(stamp(slot.run.state, verb('recall')))), 'saved');
  assert.equal(schema(disk.raw), 'worlds/7');
  await carryAndVerify(disk, slot, slot.run.state);
  // A native v8 journey can be imported into an empty slot for the cold replay witness.
  const outgoing = until(embark(start(3), { principal: 99 }), s => scene(s) === 'shop');
  const before = stock(outgoing), native = memorySlot(), writer = await native.open();
  assert.equal(await writer.commit(outgoing), 'saved');
  const commit = async transform => {
    const cold = await native.open();
    assert.equal(await cold.commit(transform(cold.run.state)), 'saved');
  };
  await commit(s => act(s, 'recall'));
  await commit(s => swap(s, 'rogue'));
  await commit(s => embark(s));
  await commit(select);
  const locked = stock((await native.open()).run.state);
  assert.equal(locked.find(x => x.slot === 'class-card').unavailable, true);
  await commit(s => act(s, 'recall'));
  await commit(s => swap(s, 'warrior'));
  await commit(s => embark(s));
  await commit(select);
  assert.deepEqual(stock((await native.open()).run.state), before);
});

test('explicit new campaign recovers or replaces the slot only with a different fresh Traveler', async () => {
  const next = createTraveler({ campaignId: 'new-trip', initialJobId: 'rogue' });
  for (const old of ['{unreadable', null, towerEnvelopeFor(serializeWorldsV7Session(start7()))]) {
    const disk = memorySlot(old), slot = await disk.open();
    if (!old) assert.equal(await slot.commit(createTraveler()), 'saved');
    const before = disk.raw;
    assert.notEqual(await slot.commit(next), 'saved');
    assert.equal(await slot.commit(createTraveler(), undefined, undefined, { replace: true }),
      old === '{unreadable' ? 'saved' : 'failed');
    if (old !== '{unreadable') assert.equal(disk.raw, before);
    const live = await disk.open();
    assert.equal(await live.commit(swap(createTraveler({ campaignId: 'other-trip' }), 'rogue'), undefined, undefined,
      { replace: true }), 'failed');
    disk.writes.length = 0;
    assert.equal(await live.commit(next, undefined, undefined, { replace: true }), 'saved');
    assert.deepEqual(disk.writes, [WORLDS_SAVE_KEY]);
    assert.deepEqual((await disk.open()).run.state, next);
  }
});

test('UTF-8 <= 64 KiB chunk boundaries preserve literal root bytes and independent SHA-256', async () => {
  const limit = TRAVELER_CARRY_CHUNK_LIMIT;
  const multibyte = 'a'.repeat(limit - 1) + '界😀é'.repeat(10000);
  const chunks = splitTravelerCarry(multibyte);
  assert.equal(chunks.join(''), multibyte);
  assert.equal(Buffer.byteLength(chunks[0]), limit - 1);
  assert.ok(chunks.every(chunk => Buffer.byteLength(chunk) <= limit && chunk.isWellFormed()));
  const tower = start7('界😀é');
  const wire = towerEnvelopeFor(serializeWorldsV7Session(tower));
  const raw = ' '.repeat(limit - 1 - wire.indexOf('界')) + wire + '\n';
  const disk = memorySlot(raw);
  const keys = await carryAndVerify(disk, await disk.open(), tower);
  assert.equal(keys.length, 2);
  assert.equal(Buffer.byteLength(disk.values.get(keys[0])), limit - 1);
  assert.ok(disk.values.get(keys[1]).startsWith('界😀é'));
});

test('tampered, missing and conflicting orphan chunks fail closed; quota/CAS publish nothing early', async () => {
  const raw = ' '.repeat(66000) + towerEnvelopeFor(serializeWorldsV7Session(start7()));
  const disk = memorySlot(raw), slot = await disk.open(), stale = await disk.open();
  const next = slot.dispatch(switchCommand(slot.project()));
  const keys = [0, 1].map(i => travelerCarryKey(digest(raw), i));
  const page = towerPageKey(next.campaignId, 0);
  for (const key of [keys[0], keys[1], page, WORLDS_SAVE_KEY]) {
    disk.storage.beforeWrite = k => { if (k === key) throw new Error('quota'); };
    assert.equal(await slot.commit(next), 'failed');
    assert.equal(disk.raw, raw);
    assert.equal(disk.codec.decode(raw).run.state.mode, 'tower');
  }
  delete disk.storage.beforeWrite;
  const original = disk.values.get(keys[0]);
  disk.values.set(keys[0], 'orphan with wrong bytes');
  const before = disk.writes.length;
  assert.equal(await slot.commit(next), 'failed');
  assert.equal(disk.writes.length, before);
  disk.values.set(keys[0], original);
  assert.equal(await slot.commit(next), 'saved');
  const after = disk.writes.length;
  assert.equal(await stale.commit(next), 'stale');
  assert.equal(disk.writes.length, after);
  const saved = disk.raw;
  for (const key of [...keys, page]) {
    const before = disk.values.get(key);
    for (const bytes of [null, 'x' + before.slice(1)]) {
      if (bytes === null) disk.values.delete(key);
      else disk.values.set(key, bytes);
      const broken = await disk.open();
      assert.deepEqual(broken.run, recovery);
      assert.equal(await broken.commit(next), 'recovery');
      assert.equal(disk.raw, saved);
      assert.equal(disk.writes.length, after);
    }
    disk.values.set(key, before);
  }
  assert.equal((await disk.open()).run.state.equippedJobId, 'rogue');
});

test('strict native wire rejects job, custody and ordered ledger forgery', () => {
  const s = embark(swap(start(), 'rogue'));
  const text = serializeTraveler(s);
  assert.deepEqual(deserializeTraveler(text), s);
  for (const mutate of [root => root.initialJobId = 'rogue', root => root.equippedJobId = 'warrior', root => root.revision++,
    root => root.ledgerHead.pendingEntries[0].jobId = 'rogue',
    root => root.ledgerHead.pendingEntries[1].receipts[0].treasuryAfter++,
    root => root.ledgerHead.pendingEntries.reverse()]) {
    const root = JSON.parse(text);
    mutate(root);
    assert.throws(() => deserializeTraveler(JSON.stringify(root)), TypeError);
  }
  assert.throws(() => serializeTraveler({ ...s, base: { ...s.base, hp: s.base.hp + 1 } }), /projection differs/);
});
