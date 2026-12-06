import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { getEnemyIntent } from '../../src/engine/effects.js';
import { decodeWorldsV6Snapshot, dispatchWorldsV6Session, HAMLET_LEDGER_SCHEMA, serializeWorldsV6Session } from '../../src/engine/hamlet-serialize.js';
import { previewTowerPlay, previewTowerRunEndTurn, towerDestinations, towerQuotes, towerStock, towerReachable } from '../../src/engine/tower-run.js';
import { carryTower, decodeWorldsV7Snapshot, deserializeTower, dispatchWorldsV7Session, isSafeTowerCarry, projectSafeBridge6,
  sealTowerLedgerPages, serializeTower, serializeWorldsV7Session, TOWER_LEDGER_PAGE_LIMIT, validateTower, verifyTowerLedgerChain } from '../../src/engine/tower-serialize.js';
import { CLIMB_EVENTS } from '../../src/engine/world-climb-events.js';
import { currentRoom, resolveWorldVerb } from '../../src/engine/world-v3.js';
import { openCoordinatedWorldsHamletSlot, verifyHamletBundle, worldsHamletCodec } from '../../src/ui/hamlet-storage.js';
import { exportTowerBundle, openCoordinatedWorldsTowerSlot, towerPageKey, verifyTowerBundle, WORLDS_SAVE_KEY, worldsTowerCodec } from '../../src/ui/tower-storage.js';
import { CIPHER_STRIP } from '../../src/worlds/era-rules.js';
import { TOWER_LEDGER_SCHEMA } from '../../src/worlds/tower-catalog.js';
import * as old from '../fixtures/hamlet-policy.js';
import { eraAction } from '../fixtures/world-era-policy.js';
import { climbAction, fightAction } from '../fixtures/world-climb-policy.js';
import { act, at, chisel, embark, forgeStarter, loadoutFor, policy, recall, sceneOf, select, stamp, start, step, toCamp, until,
  verb } from '../fixtures/tower-policy.js';

const dir = version => new URL(`../fixtures/worlds-v${version}/`, import.meta.url);
const fixture = (v, name) => readFileSync(new URL(`${name}.json`, dir(v)), 'utf8').trimEnd();
const files = v => readdirSync(dir(v)).filter(name => name.endsWith('.json')).sort();
const end = { type: 'END_TURN' };
const legacyEnvelope = snapshot => JSON.stringify({ revision: '1-2-3-4', snapshot });
const schemaOf = root => JSON.parse(JSON.parse(root).snapshot).schema;
const wrapped6 = v6 => ({ schema: v6.schema, mode: 'bridge6', v6 });
const snapshot6 = name => decodeWorldsV6Snapshot(fixture(6, name)).state;
const underlying = state => state.mode === 'bridge6' ? underlying(state.v6) : state.mode === 'bridge5' ? underlying(state.v5) :
  state.mode === 'bridge4' ? underlying(state.v4) : state.mode === 'bridge' ? state.v3 : state;

function store(raw = null, options, bundle = null) {
  const bytes = new Map(raw === null ? [] : [[WORLDS_SAVE_KEY, raw]]);
  if (bundle) for (const [i, page] of bundle.pages.entries()) bytes.set(towerPageKey(JSON.parse(page).campaignId, i), page);
  const calls = [];
  let meta, queue = Promise.resolve();
  const storage = {
    getItem(key) { return bytes.get(key) ?? null; },
    setItem(key, value) { calls.push([key, value]); storage.beforeWrite?.(key); bytes.set(key, value); },
  };
  const exclusive = fn => {
    const next = queue.then(() => fn(meta, replacement => { meta = replacement; }));
    queue = next.catch(() => {});
    return next;
  };
  const codec = worldsTowerCodec(storage, options);
  return { bytes, calls, storage, codec, exclusive, get raw() { return storage.getItem(WORLDS_SAVE_KEY); },
    open: () => openCoordinatedWorldsTowerSlot(storage, exclusive, options) };
}

function oldAction(state) {
  if (state.mode === 'hamlet') return state.activeLeg ? old.policy(state, { deliver: true }) :
    verb('embark', state.openCommission.packId, { routeKind: 'commission', loadout: old.loadoutFor(state) });
  const { kind, world } = state.scene;
  if (state.mode === 'climb') return climbAction(state, { events: CLIMB_EVENTS });
  if (state.mode === 'eras') return eraAction(state, { witness: 'custody' });
  if (kind === 'sceneCombat' || kind === 'duel') return fightAction(state);
  if (kind === 'room') {
    const cipher = currentRoom(state)?.choices?.decrypt;
    if (cipher && !state.items.includes(CIPHER_STRIP)) return verb('decrypt', cipher.targetId, 'short-short-long');
    return verb('pass');
  }
  assert.equal(kind, 'endpoint');
  const id = world === 'kiln' ? 'colossus' : 'sovereign';
  return resolveWorldVerb(state, 'attack', id).allowed ? verb('attack', id) : verb('duel', id);
}

function assertCarry(camp, s) {
  assert.equal(s.mode, 'tower');
  assert.deepEqual(s.origin, { kind: 'carry6', boundary: camp });
  for (const key of ['campaignId', 'seed', 'heroId', 'revision', 'stars', 'base', 'chronicleLedger', 'districtUses',
    'firstPay', 'nextCommissionNo', 'lastReturn', 'ledgerHead']) assert.deepEqual(s[key], camp[key], key);
  assert.equal(s.activeLeg, null);
  assert.equal(s.openCommission, null);
}

function finishBridge(s, label) {
  for (let i = 0; projectSafeBridge6(s).mode !== 'tower'; i++) {
    assert.ok(i < 550, `${label}: legacy bridge didn't reach camp`);
    const oldState = underlying(s);
    const cmd = stamp(oldState, oldAction(oldState));
    const pinned = dispatchWorldsV6Session(s.v6, cmd);
    s = dispatchWorldsV7Session(s, cmd);
    assert.equal(s.mode, 'bridge6');
    assert.deepEqual(s.v6, pinned);
    if (!i || projectSafeBridge6(s).mode === 'tower') assert.equal(serializeWorldsV7Session(s), serializeWorldsV6Session(pinned));
  }
  return projectSafeBridge6(s);
}

const roundTrip = (state, options) => {
  const raw = serializeTower(state, options), copy = deserializeTower(raw, options);
  assert.deepEqual(copy, state);
  assert.equal(serializeTower(copy, options), raw);
  return copy;
};

test('all 30 historical worlds/1–5 fixtures follow pinned transitions before a lossless carry', async () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(v => files(v).length), [5, 4, 6, 7, 8]);
  for (const version of [1, 2, 3, 4, 5]) for (const name of files(version)) {
    const text = fixture(version, name.slice(0, -5));
    const disk = store(legacyEnvelope(text));
    const { run } = await disk.open();
    const { state, migration } = decodeWorldsV6Snapshot(text);
    assert.deepEqual(run.state, wrapped6(state), name);
    assert.deepEqual(run.migration, migration, name);
    const native = finishBridge(run.state, name);
    assertCarry(native.origin.boundary, native);
    roundTrip(native);
    assert.deepEqual(disk.calls, [], name);
  }
});

test('seven pinned v6 roots round-trip exactly; active scenes and an open camp commission cannot carry early', async () => {
  assert.deepEqual(files(6), ['base.json', 'ledger-bundle.json', 'mid-combat.json', 'open-commission.json', 'pending-draft.json',
    'settled-0.json', 'settled-6.json', 'signed-route.json']);
  const codec6 = worldsHamletCodec({});
  for (const name of files(6).map(name => name.slice(0, -5)).filter(name => name !== 'ledger-bundle')) {
    const text = fixture(6, name);
    const s = snapshot6(name);
    assert.equal(serializeWorldsV6Session(s), text, name);
    const disk = store(codec6.encode(s));
    const { run } = await disk.open();
    const unsafe = ['mid-combat', 'pending-draft', 'open-commission'].includes(name);
    assert.equal(isSafeTowerCarry(s), !unsafe);
    assert.deepEqual(run.state, wrapped6(s));
    if (unsafe) assert.throws(() => carryTower(s), /requires a safe/);
    const carried = finishBridge(run.state, name);
    if (!unsafe) assertCarry(s, carried);
    else assertCarry(carried.origin.boundary, carried);
    roundTrip(carried);
    assert.deepEqual(disk.calls, []);
  }
  const fresh = carryTower(snapshot6('base'));
  assert.equal(fresh.kilnMode, 'tower');
  assert.deepEqual(fresh.unlockedDepths, ['tower:21']);
  const open = snapshot6('open-commission');
  assert.equal(open.activeLeg, null);
  assert.ok(open.openCommission);
  assert.ok(snapshot6('mid-combat').activeLeg.scene.inputs.length);
  assert.equal(snapshot6('pending-draft').activeLeg.scene.kind, 'reward');
});

test('unsafe v6 boundary actions use the v6 writer, only their successor writes a v7 root', async () => {
  const s = snapshot6('pending-draft');
  const disk = store(worldsHamletCodec({}).encode(s));
  const writer = await disk.open();
  assert.deepEqual(disk.calls, []);
  const next = dispatchWorldsV7Session(writer.run.state, stamp(s, verb('recall')));
  assert.equal(next.mode, 'bridge6');
  assert.equal(next.v6.activeLeg, null);
  assert.equal(await writer.commit(next), 'saved');
  assert.equal(schemaOf(disk.raw), 'worlds/6');
  const v7 = dispatchWorldsV7Session(writer.run.state, stamp(next.v6, verb('embark', 'tower:21')));
  assert.equal(v7.mode, 'tower');
  assert.equal(await writer.commit(v7), 'saved');
  assert.equal(schemaOf(disk.raw), 'worlds/7');
  assert.deepEqual(disk.calls.map(([key]) => key), [WORLDS_SAVE_KEY, WORLDS_SAVE_KEY]);
  assert.deepEqual(writer.run.state.origin.boundary, next.v6);
});

test('legacy signed-star route preserves reversals and transit; settled roots need no replay', () => {
  let s = carryTower(snapshot6('signed-route'));
  assert.equal(s.stars.marsh, 4);
  assert.equal(s.kilnMode, 'legacy-era');
  assert.deepEqual(s.milestones, []);
  assert.equal(s.stars.kiln, 2);
  s = toCamp(embark(s, 'tower:21', loadoutFor(s)), { deliver: true });
  assert.equal(s.stars.kiln, 3); // In legacy, unlike fresh F22, Deliver rewinds.
  let transit = embark(s, 'tower:21', { principal: Math.min(s.base.treasury, 100) });
  assert.ok(transit.activeLeg.transit);
  assert.deepEqual(towerReachable(transit), []);
  transit = act(transit, 'deliver', 'crown-anvil');
  assert.equal(transit.stars.kiln, 4);
  for (let star = 4; star < 6; star++) {
    assert.equal(transit.stars.kiln, star);
    transit = toCamp(embark(transit, 'tower:21', loadoutFor(transit)), { deliver: true });
  }
  assert.ok(transit.act1Complete);
  assert.deepEqual(transit.milestones, []);
  assert.equal(transit.epilogueRouteId, 'kiln:epilogue6');
  assert.equal(transit.stars.marsh, 4);
  roundTrip(transit);
  for (const star of [0, 6]) {
    const legacy = snapshot6(`settled-${star}`);
    const camp = carryTower(legacy);
    assertCarry(legacy, camp);
    assert.equal(camp.stars.kiln, star);
    assert.equal(camp.act1Complete, true);
    assert.ok(camp.unlockedDepths.includes('tower:24'));
    assert.equal(camp.epilogueRouteId, `kiln:epilogue${star}`);
    assert.deepEqual(towerDestinations(camp, { maxAct: 1 }), ['side:marsh', camp.epilogueRouteId]);
    assert.deepEqual(towerDestinations(camp), ['side:marsh', 'tower:24', camp.epilogueRouteId]);
  }
  assert.ok(Object.hasOwn(snapshot6('settled-0').districtUses, 'central-lab'));
});

test('v7 reclaims a failed v6 root write’s orphan while treating the referenced v6 prefix as read-only', async () => {
  const v6 = JSON.parse(fixture(6, 'ledger-bundle'));
  assert.ok(verifyHamletBundle(v6));
  assert.equal(v6.pages.length, 3);
  const options = { maxPageBytes: 1100 };
  const disk = store(v6.root, options, v6);
  assert.equal(disk.calls.length, 0);
  const v6Slot = await openCoordinatedWorldsHamletSlot(disk.storage, disk.exclusive, { maxPageBytes: 8192 });
  let unpublished = v6Slot.run.state;
  // Use the real v6 writer to seal a tail, but fail only the root write.
  for (let i = 0; i < 17; i++) unpublished = old.recall(old.embark(unpublished));
  const orphanKey = towerPageKey(unpublished.campaignId, v6.pages.length);
  disk.storage.beforeWrite = key => { if (key === WORLDS_SAVE_KEY) throw new Error('quota'); };
  assert.equal(await v6Slot.commit(unpublished, undefined, undefined, { replace: true }), 'failed');
  disk.storage.beforeWrite = null;
  const orphan = disk.bytes.get(orphanKey);
  assert.equal(JSON.parse(orphan).schema, HAMLET_LEDGER_SCHEMA);
  assert.equal(disk.raw, v6.root);
  const writesAfterFailure = disk.calls.length;
  const slot = await disk.open();
  assert.equal(disk.calls.length, writesAfterFailure);
  let state = projectSafeBridge6(slot.run.state);
  assert.equal(state.ledgerHead.pageCount, v6.pages.length);
  assertCarry(slot.run.state.v6, state);
  for (const id of ['card-case', 'rack', 'bandaging', 'seal', 'cauldron']) {
    const next = act(state, 'upgrade-track', id);
    assert.equal(await slot.commit(next), 'saved');
    state = slot.run.state;
  }
  const bundle = exportTowerBundle(disk.storage, options);
  assert.ok(verifyTowerBundle(bundle, options));
  assert.deepEqual(bundle.pages.slice(0, 3), v6.pages);
  assert.ok(bundle.pages.length > 3);
  const pages = bundle.pages.map(raw => JSON.parse(raw));
  assert.deepEqual(pages.slice(0, 3).map(page => page.schema), Array(3).fill(HAMLET_LEDGER_SCHEMA));
  assert.ok(pages.slice(3).every(page => page.schema === TOWER_LEDGER_SCHEMA));
  assert.notEqual(bundle.pages[3], orphan);
  assert.ok(disk.calls.slice(writesAfterFailure).some(([key, raw]) => key === orphanKey && raw === bundle.pages[3]));
  assert.ok(pages.slice(1).every((page, i) => page.prevDigest === pages[i].digest));
  assert.ok(verifyTowerLedgerChain(state, (_, i) => bundle.pages[i], options));
  assert.ok(v6.pages.every((_, i) => !disk.calls.some(([key]) => key === towerPageKey(state.campaignId, i))));
  assert.throws(() => decodeWorldsV7Snapshot(JSON.parse(bundle.root).snapshot), /missing ledger page reader/);
  for (const i of [0, 3]) {
    const pageKey = towerPageKey(state.campaignId, i);
    const original = disk.bytes.get(pageKey), writes = disk.calls.length;
    for (const bad of [null, original.replace(pages[i].schema, i === 0 ? TOWER_LEDGER_SCHEMA : HAMLET_LEDGER_SCHEMA),
      original.replace(/"digest":"./, '"digest":"!')]) {
      if (bad === null) disk.bytes.delete(pageKey);
      else disk.bytes.set(pageKey, bad);
      assert.deepEqual((await disk.open()).run, { state: null, recovery: true });
      assert.throws(() => exportTowerBundle(disk.storage, options), TypeError);
      assert.equal(disk.calls.length, writes);
    }
    disk.bytes.set(pageKey, original);
  }
  assert.deepEqual(disk.codec.decode(bundle.root).run.state, state);
  assert.throws(() => verifyTowerBundle({ ...bundle, pages: bundle.pages.slice(1) }, options), TypeError);
});

const deliveryEndpoint = () => until(embark(start(), 'tower:21', { principal: 60 }), s => at(s, 'endpoint'), { deliver: true, shop: false });
async function raceSetup() {
  const ready = deliveryEndpoint();
  // Tight threshold: the old root fits, while either tab will stage pages.
  const options = { maxPageBytes: Buffer.byteLength(JSON.stringify({ schema: TOWER_LEDGER_SCHEMA, campaignId: ready.campaignId,
    pageIndex: 0, prevDigest: null, digest: '0'.repeat(64), entries: ready.ledgerHead.pendingEntries })) };
  const disk = store(null, options), slot = await disk.open();
  assert.equal(await slot.commit(ready), 'saved');
  assert.equal(disk.calls.length, 1);
  const stale = await disk.open();
  const win = act(slot.run.state, 'deliver', 'crown-anvil');
  const retreat = recall(stale.run.state);
  for (const s of [win, retreat]) assert.ok(sealTowerLedgerPages(s, options).sealedPages.length);
  return { ready, options, disk, slot, stale, win, retreat };
}

test('two tabs at F21: one unlock; the losing CAS returns exactly stale and stages no durable pages', async () => {
  const { options, disk, slot, stale, win, retreat } = await raceSetup();
  const secondUnlock = await disk.open();
  assert.equal(await slot.commit(win), 'saved');
  const written = disk.calls.length;
  assert.equal(await secondUnlock.commit(win), 'stale');
  assert.equal(await stale.commit(retreat), 'stale');
  assert.equal(disk.calls.length, written);
  const persisted = disk.codec.decode(disk.raw).run.state;
  assert.deepEqual(persisted.milestones, [{ depthId: 'tower:21', branch: 'deliver', outcome: 'deliver' }]);
  assert.equal(persisted.lastReturn.firstKilnPay, 60);
  assert.deepEqual(persisted.unlockedDepths, ['tower:21', 'tower:22', 'side:marsh']);
  assert.ok(verifyTowerBundle(exportTowerBundle(disk.storage, options), options));
});

test('quota on a page or root leaves the old root valid; a live alternate commit may reclaim only unreferenced v7 pages', async () => {
  const { ready, options, disk, slot, win, retreat } = await raceSetup();
  const oldRoot = disk.raw, page0 = towerPageKey(ready.campaignId, 0), before = disk.calls.length;
  disk.storage.beforeWrite = key => { if (key === page0) throw new Error('quota'); };
  assert.equal(await slot.commit(win), 'failed');
  assert.deepEqual(disk.calls.slice(before).map(([key]) => key), [page0]);
  assert.equal(disk.raw, oldRoot);
  disk.storage.beforeWrite = key => { if (key === WORLDS_SAVE_KEY) throw new Error('quota'); };
  assert.equal(await slot.commit(win), 'failed');
  assert.equal(disk.raw, oldRoot);
  assert.deepEqual(disk.codec.decode(oldRoot).run.state, ready);
  assert.deepEqual(exportTowerBundle(disk.storage, options).pages, []);
  disk.storage.beforeWrite = null;
  assert.equal(await slot.commit(retreat), 'saved');
  const saved = exportTowerBundle(disk.storage, options);
  assert.ok(verifyTowerBundle(saved, options));
  const written = disk.calls.length;
  assert.equal(await slot.commit(win, undefined, undefined, { replace: true }), 'failed');
  assert.equal(disk.calls.length, written);
});

test('real Act I and Echo receipts roll over at the default 64 KiB page limit', async () => {
  let state = start();
  for (const depth of ['tower:21', 'tower:22', 'tower:23']) {
    state = toCamp(embark(state, depth, loadoutFor(state)), { deliver: true });
  }
  for (let i = 0; i < 4; i++) state = toCamp(embark(state, 'f21-3', loadoutFor(state), 'commission'), { deliver: true });
  const disk = store(), slot = await disk.open();
  assert.equal(await slot.commit(state), 'saved');
  const bundle = exportTowerBundle(disk.storage);
  assert.ok(bundle.pages.length > 1);
  assert.ok(bundle.pages.every(raw => Buffer.byteLength(raw) <= TOWER_LEDGER_PAGE_LIMIT));
  assert.ok(Buffer.byteLength(bundle.pages[0]) > 63 * 1024);
  assert.ok(verifyTowerBundle(bundle));
  assert.equal(slot.run.state.nextCommissionNo, 5);
  assert.ok(slot.run.state.act1Complete);
});

test('live v7 combat replays Temper Plate, temporary Temper, Masterwork charges and Overheat', () => {
  let camp = forgeStarter('warrior', 29);
  camp = act(act(camp, 'upgrade-track', 'instruction'), 'upgrade-track', 'instruction');
  camp = toCamp(embark(camp, 'tower:22', { principal: 120, vaultCardIds: [chisel(camp.base.vaultCards).id] }), { deliver: true }, s => {
    if (at(s, 'reward')) for (const id of ['proofing-hammer', 'scale-fold']) {
      if (sceneOf(s).draft.includes(id) && !s.activeLeg.deck.some(card => card.cardId === id)) return verb('draft', null, id);
    }
    if (at(s, 'shop')) {
      const offer = towerStock(s).find(o => ['scale-fold', 'proofing-hammer', 'thin-anvil-plate'].includes(o.id) && !o.sold && !o.unavailable);
      if (offer && offer.price + 55 <= s.activeLeg.earnedLeft + s.activeLeg.principalLeft) return verb('buy', offer.slot);
    }
  });
  const deckIds = camp.base.vaultCards.filter(card => ['thousand-forge-chisel', 'proofing-hammer', 'scale-fold'].includes(card.cardId)).map(card => card.id);
  assert.equal(deckIds.length, 3);
  for (const card of camp.base.vaultCards) if (camp.base.treasury < 205 && !deckIds.includes(card.id)) camp = act(camp, 'salvage-card', card.id);
  if (camp.base.treasury < 205) camp = act(camp, 'salvage-relic', 'slag-apron');
  camp = act(act(camp, 'upgrade-track', 'instruction'), 'upgrade-track', 'card-case');
  let s = until(embark(camp, 'tower:23', { vaultCardIds: deckIds }), x => at(x, 'endpoint'), { shop: false });
  s = act(s, 'duel', towerQuotes(s).duel.championId);
  const seen = new Set();
  for (let i = 0; i < 80 && at(s, 'fight') && seen.size < 4; i++) {
    const fight = sceneOf(s);
    const { combat, tower } = fight;
    const marks = [
      [combat.player.statuses['temper-plate'] > 0, 'plate'], [tower.temperUpgrades.length > 0, 'temper'],
      [Object.values(tower.masterworkChargesUsed).some(n => n > 0), 'charges'],
      [combat.hand.some(card => card.cardId === 'overheat'), 'overheat'],
    ];
    const unseen = marks.filter(([hit, name]) => hit && !seen.has(name));
    if (unseen.length) {
      const copy = roundTrip(s);
      assert.deepEqual(sceneOf(copy).combat.enemies.map(getEnemyIntent), combat.enemies.map(getEnemyIntent));
      assert.deepEqual(previewTowerRunEndTurn(copy), previewTowerRunEndTurn(s));
      assert.deepEqual(step(copy, end), step(s, end));
      for (const [, name] of unseen) seen.add(name);
    }
    const hand = ['proofing-hammer', 'scale-fold', 'thousand-forge-chisel'].flatMap(id => combat.hand.filter(c => c.cardId === id));
    const planned = hand.map(card => ({ card, targetId: chisel([card]) ? combat.enemies[0].id : null }))
      .find(({ card, targetId }) => previewTowerPlay(s, card.id, targetId).playable);
    s = step(s, planned ? { type: 'PLAY_CARD', cardInstanceId: planned.card.id, targetId: planned.targetId } : policy(s));
  }
  assert.deepEqual([...seen].sort(), ['charges', 'overheat', 'plate', 'temper']);
  const raw = serializeTower(s);
  assert.doesNotMatch(raw, /"combat"\s*:|"temperUpgrades"\s*:/); // only operational replay, not serialized combat internals
});

test('strict wire and runtime checks reject forged receipts, rank, economy, journal order and oversized roots', () => {
  const ready = deliveryEndpoint();
  const raw = serializeTower(ready);
  const change = mutate => {
    const root = JSON.parse(raw);
    mutate(root);
    assert.throws(() => deserializeTower(JSON.stringify(root)), TypeError);
  };
  change(root => { root.extra = 1; });
  change(root => { root.revision++; });
  change(root => { root.ledgerHead.pendingEntries.pop(); });
  change(root => { root.ledgerHead.pendingEntries.find(e => e.kind === 'loan').treasuryAfter++; });
  change(root => { root.ledgerHead.pendingEntries.find(e => e.kind === 'action').command.entityId = 'tower:23'; });
  change(root => { root.origin = { ...root.origin, ['__proto__']: { poisoned: true } }; });
  assert.throws(() => deserializeTower(raw + '你'.repeat(400_000)), /UTF-8 bytes/);
  const forged = structuredClone(forgeStarter('warrior'));
  assert.equal(validateTower(ready), ready);
  chisel(forged.base.vaultCards).forgeRank++;
  assert.throws(() => validateTower(forged), /projection differs/);
  delete forged.base.core[1];
  assert.throws(() => validateTower(forged), /sparse array/);
});
