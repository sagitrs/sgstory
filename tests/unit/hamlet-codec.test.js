import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { getEnemyIntent } from '../../src/engine/effects.js';
import { decodeWorldsV6Snapshot, deserializeHamlet, dispatchWorldsV6Session, HAMLET_LEDGER_PAGE_LIMIT, HAMLET_LEDGER_SCHEMA,
  isSafeHamletCarry, projectSafeBridge5, sealLedgerPages, serializeHamlet, sha256Hex, validateHamlet,
  verifyLedgerChain, verifyLedgerPage } from '../../src/engine/hamlet-serialize.js';
import { currentHamletEvent, previewHamletPlay } from '../../src/engine/hamlet-run.js';
import { CLIMB_EVENTS } from '../../src/engine/world-climb-events.js';
import { eraDistrictSlots, eraWorldCleared } from '../../src/engine/world-era.js';
import { decodeWorldsV5Snapshot, dispatchWorldsV5, serializeEra } from '../../src/engine/world-era-serialize.js';
import { currentRoom, resolveWorldVerb } from '../../src/engine/world-v3.js';
import { exportHamletBundle, hamletPageKey, openCoordinatedWorldsHamletSlot, verifyHamletBundle,
  WORLDS_SAVE_KEY, worldsHamletCodec } from '../../src/ui/hamlet-storage.js';
import { BOX, CLASP, FREQUENCY_JAM } from '../../src/worlds/era-items.js';
import { CIPHER_STRIP, DELIVERY_GOODS } from '../../src/worlds/era-rules.js';
import { classifyHamletCard, classifyHamletRelic } from '../../src/worlds/hamlet-rules.js';
import { act, embark, loadoutFor, policy, recall, select, start, stamp, step, toCamp, until, verb } from '../fixtures/hamlet-policy.js';
import { climbAction, fightAction } from '../fixtures/world-climb-policy.js';
import { eraAction } from '../fixtures/world-era-policy.js';

const dir = version => new URL(`../fixtures/worlds-v${version}/`, import.meta.url);
const fixture = (version, name) => readFileSync(new URL(name, dir(version)), 'utf8');
const legacyEnvelope = snapshot => JSON.stringify({ revision: '1-2-3-4', snapshot });
const schemaOf = root => JSON.parse(JSON.parse(root).snapshot).schema;
const legacy = s => s.mode === 'bridge5' ? legacy(s.v5) : s.mode === 'bridge4' ? legacy(s.v4) : s.mode === 'bridge' ? s.v3 : s;
const carryFixture = name => projectSafeBridge5(decodeWorldsV6Snapshot(fixture(5, name)).state);
const end = { type: 'END_TURN' };
const play = (card, target) => ({ type: 'PLAY_CARD', cardInstanceId: card.id, targetId: target });

function store(raw = null, options) {
  const bytes = new Map(raw === null ? [] : [[WORLDS_SAVE_KEY, raw]]);
  const calls = [];
  let meta, queue = Promise.resolve();
  const mock = {
    getItem(key) { return bytes.get(key) ?? null; },
    setItem(key, value) {
      calls.push([key, value]);
      mock.beforeWrite?.(key, value);
      bytes.set(key, value);
    },
  };
  const exclusive = fn => {
    const next = queue.then(() => fn(meta, newMeta => { meta = newMeta; }));
    queue = next.catch(() => {});
    return next;
  };
  const codec = worldsHamletCodec(mock, options);
  return { bytes, calls, mock, codec, exclusive, get raw() { return mock.getItem(WORLDS_SAVE_KEY); },
    open: () => openCoordinatedWorldsHamletSlot(mock, exclusive, options) };
}

test('SHA-256 agrees with NIST short and multi-block vectors and exact UTF-8 bytes', () => {
  for (const [message, digest] of [
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
    ['a'.repeat(1_000_000), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0'],
    ['灰烬十字口 猫🐉', '0f8ae5424a593a997157170ed9b04a0e92c231e02863249da6417f79b54d3120'],
  ]) assert.equal(sha256Hex(message), digest);
  assert.equal(sha256Hex('\ud800'), sha256Hex('\ufffd'));
});

function oldAction(wrapped) {
  const state = legacy(wrapped);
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

function assertCarry(old, s) {
  assert.equal(s.mode, 'hamlet');
  assert.deepEqual(s.origin, { kind: 'carry5', boundary: old });
  for (const key of ['heroId', 'revision', 'seed', 'campaignId', 'stars']) assert.deepEqual(s[key], old[key]);
  assert.equal(s.base.treasury, old.gold);
  assert.equal(s.base.hp, old.hp);
  assert.equal(s.base.maxHP, old.maxHP);
  assert.equal(s.base.nextId, old.nextCardId);
  for (const [kind, key] of [['starter', 'core'], ['ordinary', 'vaultCards'], ['countdown-curse', 'curses']]) {
    assert.deepEqual(s.base[key], old.deck.filter(c => classifyHamletCard(c, old.heroId) === kind));
  }
  assert.equal(s.base.linkedJamId, old.deck.find(c => c.cardId === FREQUENCY_JAM.id)?.id ?? null);
  assert.equal(s.base.keepsakes.includes(BOX), s.base.linkedJamId !== null);
  assert.deepEqual(s.base.vaultRelics, old.items.filter(id => ['ordinary', 'story-rare'].includes(classifyHamletRelic(id).kind)));
  assert.deepEqual(s.base.keepsakes, old.items.filter(id => classifyHamletRelic(id).kind === 'keepsake'));
  assert.ok(old.items.filter(id => classifyHamletRelic(id).kind === 'freight').every(id =>
    Object.values(s.chronicleLedger.routes).filter(route => route.routeFreight === id).length === 1));
  for (const world of ['kiln', 'marsh']) {
    assert.equal(s.chronicleLedger.cleared[world], eraWorldCleared(old, world));
    assert.equal(!!s.chronicleLedger.services[world], old.visits.some(v => v.kind === 'service' && v.world === world) ||
      !!old.origin.boundary?.floors[world].stopServiceUsed);
  }
  assert.equal(s.firstPay, eraWorldCleared(old, 'kiln'));
  assert.deepEqual(Object.keys(s.districtUses), old.visits.filter(v => v.kind === 'district').map(v => v.address));
  assert.ok(s.chronicleLedger.unlockedPacks.includes('f21-3'));
  assert.deepEqual(deserializeHamlet(serializeHamlet(s)), s);
}

test('all 22 historical captures and eight native v5 fixtures bridge through their pinned writers and carry losslessly', () => {
  const counts = [];
  for (const version of [1, 2, 3, 4, 5]) {
    const files = readdirSync(dir(version)).filter(name => name.endsWith('.json')).sort();
    counts.push(files.length);
    for (const name of files) {
      const snapshot = fixture(version, name);
      const before = legacyEnvelope(snapshot);
      const disk = store(before);
      const decoded = disk.codec.decode(before).run;
      const pinned = decodeWorldsV5Snapshot(snapshot);
      assert.equal(decoded.state.mode, 'bridge5', name);
      assert.deepEqual(decoded.state.v5, pinned.state, name);
      assert.deepEqual(decoded.migration, pinned.migration, name);
      if (version === 5) assert.equal(serializeEra(pinned.state), snapshot.trimEnd(), name);
      if (version === 5 && ['mid-fight.json', 'pending-draft.json', 'extracted-route.json'].includes(name)) {
        assert.equal(isSafeHamletCarry(pinned.state), false, name);
      }
      let s = decoded.state;
      for (let i = 0; projectSafeBridge5(s).mode !== 'hamlet'; i++) {
        assert.ok(i < 400, `${version}/${name}: never reached a safe carry`);
        const cmd = stamp(legacy(s), oldAction(s));
        const [a, b] = [[], []];
        const old = dispatchWorldsV5(s.v5, cmd, undefined, fact => a.push(fact));
        s = dispatchWorldsV6Session(s, cmd, fact => b.push(fact));
        assert.deepEqual(a, b, name);
        assert.deepEqual(s.v5, old, name);
        // Sample the actual pinned publication before and at the carry.
        if (!i || isSafeHamletCarry(s.v5)) assert.equal(JSON.parse(disk.codec.encode(s)).snapshot, serializeEra(old));
      }
      assertCarry(s.v5, projectSafeBridge5(s));
      assert.equal(disk.raw, before, name);
      assert.equal(disk.calls.length, 0, name);
    }
  }
  assert.deepEqual(counts, [5, 4, 6, 7, 8]);
});

test('v5 fixtures pin exact scene and outcome boundaries, including paid districts and live assists', () => {
  const read = name => decodeWorldsV5Snapshot(fixture(5, `${name}.json`)).state;
  const live = read('mid-fight');
  assert.equal(live.scene.kind, 'fight');
  assert.ok(live.scene.combat.cards.some(card => card.id.startsWith('assist-')));
  assert.ok(live.items.includes(CLASP) && live.items.includes(BOX));
  assert.ok(live.scene.combat.cards.some(card => card.id === FREQUENCY_JAM.id));
  assert.equal(live.scene.sidecar.firstAttackUsed, true);
  assert.ok(live.scene.sidecar.stunTarget);
  assert.equal(read('extracted-route').scene.kind, 'base');
  assert.equal(read('pending-draft').scene.kind, 'reward');
  assert.ok(read('duel-clear').visits.at(-1).rows.at(-1).ops.some(([op]) => op === 'win'));
  assert.ok(read('deliver-clear').visits.at(-1).rows.at(-1).ops.some(([op]) => op === 'deliver'));
  assert.equal(read('base').revision, 0);
  const district = read('spent-district');
  assert.equal(district.scene.kind, 'district');
  assert.ok(eraDistrictSlots(district).filter(slot => slot.used).length >= 2);
  const old = read('keepsakes-carry');
  assert.ok(old.deck.filter(c => classifyHamletCard(c, old.heroId) === 'starter').length < 10);
  assert.ok(old.deck.some(card => card.upgraded));
  assert.equal(isSafeHamletCarry({ ...old, gold: old.gold + 99 }), false);
  assert.equal(isSafeHamletCarry({ ...old, deck: old.deck.filter(c => c.cardId !== FREQUENCY_JAM.id) }), false);
});

test('the action that reaches safety writes v5; only the next committed action writes v6', async () => {
  const snapshot = fixture(5, 'pending-draft.json');
  const disk = store(legacyEnvelope(snapshot));
  const slot = await disk.open();
  assert.equal(disk.calls.length, 0);
  let state = slot.run.state;
  // Finish the climb mostly in memory, then start the actual CAS at the
  // pending endpoint draft, directly before the publication boundary.
  while (state.v5.scene.kind !== 'reward' || state.v5.scene.r !== 11) {
    state = dispatchWorldsV6Session(state, stamp(state.v5, oldAction(state)));
    assert.equal(state.mode, 'bridge5');
  }
  const endpoint = store(disk.codec.encode(state));
  const writer = await endpoint.open();
  const next = dispatchWorldsV6Session(writer.run.state, stamp(state.v5, verb('draft')));
  assert.equal(next.mode, 'bridge5');
  assert.equal(await writer.commit(next), 'saved');
  assert.equal(schemaOf(endpoint.raw), 'worlds/5');
  assert.deepEqual(endpoint.codec.decode(endpoint.raw).run.state, next);
  assert.equal(projectSafeBridge5(next).mode, 'hamlet');
  assert.equal(endpoint.calls.length, 1);
  const action = dispatchWorldsV6Session(next, stamp(next.v5, verb('embark', 'kiln')));
  assert.equal(await writer.commit(action), 'saved');
  assert.equal(schemaOf(endpoint.raw), 'worlds/6');
  assert.equal(endpoint.calls.length, 2);
  assert.deepEqual(writer.run.state, action);
  assert.equal(action.base.treasury, next.v5.gold);
});

function roundTrip(s) {
  const bytes = serializeHamlet(s);
  const copy = deserializeHamlet(bytes);
  assert.deepEqual(copy, s);
  assert.equal(serializeHamlet(copy), bytes);
  return copy;
}

test('v6 replay preserves a live Jam stun, Steam Clasp, hand, intent, draw order and RNG', () => {
  const camp = carryFixture('keepsakes-carry.json');
  let s = select(embark(camp, 'f21-3', { activeKeepsake: CLASP }, 'commission'));
  const ready = state => {
    if (state.activeLeg.scene.kind !== 'fight') return false;
    const { combat } = state.activeLeg.scene;
    const jam = combat.hand.find(card => card.cardId === FREQUENCY_JAM.id);
    return jam && combat.enemies.some(enemy => previewHamletPlay(state, jam.id, enemy.id).playable);
  };
  s = until(s, ready);
  const jam = s.activeLeg.scene.combat.hand.find(card => card.cardId === FREQUENCY_JAM.id);
  const enemy = s.activeLeg.scene.combat.enemies.find(enemy => previewHamletPlay(s, jam.id, enemy.id).playable);
  const jammed = step(s, play(jam, enemy.id));
  assert.equal(jammed.activeLeg.scene.sidecar.stunTarget, enemy.id);
  const reloaded = roundTrip(jammed);
  const wire = JSON.parse(serializeHamlet(jammed)).activeLeg.scene;
  assert.deepEqual(Object.keys(wire.origin).sort(), ['nodeId', 'targetId']);
  assert.ok(!Object.hasOwn(wire, 'combat') && !Object.hasOwn(wire, 'sidecar'));
  assert.deepEqual(reloaded.activeLeg.scene.combat.enemies.map(getEnemyIntent), jammed.activeLeg.scene.combat.enemies.map(getEnemyIntent));
  assert.deepEqual(step(reloaded, end), step(jammed, end));
});

test('v6 Chronicle replay preserves an authored assist, its Clasp block and a live Jam stun in the same fight', () => {
  const camp = carryFixture('keepsakes-carry.json');
  const door = until(embark(camp, 'kiln', { activeKeepsake: CLASP }), s => currentHamletEvent(s)?.id === 'last-cart');
  const fight = act(door, 'attack', 'guard-runner');
  const { origin, combat } = fight.activeLeg.scene;
  const assist = combat.hand[0];
  assert.equal(assist.id, 'assist-last-cart-rebel-scout');
  assert.equal(assist.id, origin.assistDef.id);
  const foe = combat.enemies.find(e => previewHamletPlay(fight, assist.id, e.id).playable);
  const block = previewHamletPlay(fight, assist.id, foe.id).claspBlock;
  assert.ok(block > 0);
  let s = step(roundTrip(fight), play(assist, foe.id));
  assert.equal(s.activeLeg.scene.sidecar.firstAttackUsed, true);
  assert.equal(s.activeLeg.scene.combat.player.block, combat.player.block + block);
  let jam;
  for (let i = 0; i < 4; i++) {
    jam = s.activeLeg.scene.combat.hand.find(card => card.cardId === FREQUENCY_JAM.id);
    if (jam) break;
    s = step(s, end);
  }
  assert.ok(jam);
  s = step(s, play(jam, foe.id));
  assert.equal(s.activeLeg.scene.sidecar.stunTarget, foe.id);
  assert.equal(s.activeLeg.scene.sidecar.firstAttackUsed, true);
  assert.deepEqual(step(roundTrip(s), end), step(s, end));
});

const reducedThreshold = { maxPageBytes: 800 };
const nextSmall = s => recall(embark(s, 'f21-3', {}, 'commission'));

test('actual multi-commission history packs into multiple immutable 64 KiB pages and a small root', async () => {
  let s = start();
  for (let i = 0; i < 48; i++) s = toCamp(embark(s, 'f21-3', loadoutFor(s), 'commission'), { deliver: true });
  assert.equal(s.nextCommissionNo, 49);
  const disk = store();
  const slot = await disk.open();
  assert.equal(await slot.commit(s, undefined, undefined, { replace: true }), 'saved');
  const sealed = slot.run.state;
  const { ledgerHead } = sealed;
  assert.ok(ledgerHead.pageCount >= 3);
  assert.equal(ledgerHead.pendingEntries.length, 0);
  assert.equal(s.ledgerHead.pageCount, 0, 'the input state was not mutated');
  assert.ok(Buffer.byteLength(JSON.parse(disk.raw).snapshot) < 100 * 1024);
  const bundle = exportHamletBundle(disk.mock);
  assert.ok(bundle.pages.every(page => Buffer.byteLength(page) <= HAMLET_LEDGER_PAGE_LIMIT));
  assert.ok(bundle.pages.slice(0, -1).every(page => Buffer.byteLength(page) > 63 * 1024));
  assert.equal(disk.calls.at(-1)[0], WORLDS_SAVE_KEY);
  assert.ok(verifyHamletBundle(bundle));
  assert.deepEqual(disk.codec.decode(disk.raw).run.state, sealed);
  assert.equal(sealed.base.treasury, s.base.treasury);
  assert.equal(verifyLedgerChain(ledgerHead, sealed.campaignId, (_, i) => bundle.pages[i]), true);
  for (const change of [
    b => { const e = JSON.parse(b.root); const snapshot = JSON.parse(e.snapshot); snapshot.seed = 'changed'; e.snapshot = JSON.stringify(snapshot); b.root = JSON.stringify(e); },
    b => { b.pages.pop(); },
    b => { b.pages.push(b.pages.at(-1)); },
    b => { b.pages.reverse(); },
    b => { b.pages[0] = b.pages[0].replace('commission-clear', 'commission-fraud'); },
  ]) {
    const bad = structuredClone(bundle);
    change(bad);
    assert.throws(() => verifyHamletBundle(bad), TypeError);
  }
});

async function pageBoundary() {
  const initial = start();
  const disk = store(null, reducedThreshold);
  const slot = await disk.open();
  assert.equal(await slot.commit(initial), 'saved');
  let s = initial;
  for (let i = 0; i < 20; i++) {
    const next = s.activeLeg ? recall(s) : embark(s, 'f21-3', {}, 'commission');
    if (sealLedgerPages(next, reducedThreshold).sealedPages.length) return { s, next, disk, slot };
    assert.equal(await slot.commit(next), 'saved');
    s = next;
  }
  assert.fail('no page boundary');
}

test('quota during page staging preserves the old root and leaves the slot retryable', async () => {
  const { next, disk, slot, s } = await pageBoundary();
  const raw = disk.raw;
  const n = disk.calls.length;
  const pageKey = hamletPageKey(s.campaignId, 0);
  disk.mock.beforeWrite = key => {
    if (key === pageKey) throw new DOMException('quota', 'QuotaExceededError');
  };
  assert.equal(await slot.commit(next), 'failed');
  assert.deepEqual(disk.calls.slice(n).map(([key]) => key), [pageKey], 'no root write was attempted');
  assert.equal(disk.bytes.has(pageKey), false);
  assert.equal(disk.raw, raw);
  assert.deepEqual(slot.run.state, s);
  disk.mock.beforeWrite = null;
  assert.equal(await slot.commit(next), 'saved');
  assert.deepEqual(disk.codec.decode(disk.raw).run.state, slot.run.state);
});

async function competingSeals() {
  const s = until(embark(start(), 'f21-3', { principal: 99 }, 'commission'), state => state.activeLeg.scene.kind === 'clear');
  const [a, b] = s.activeLeg.scene.draft.map(finalDraftCardId => recall(s, { finalDraftCardId }));
  // End page 0 just after the chosen draft, leaving the return receipt for
  // the next page. The same revision can thus produce genuinely different
  // bytes for page 0, not just different tails after an identical prefix.
  const draftEnd = s.ledgerHead.pendingEntries.length + 1;
  const options = { maxPageBytes: Math.max(...[a, b].map(state => Buffer.byteLength(JSON.stringify({
    schema: HAMLET_LEDGER_SCHEMA, campaignId: s.campaignId, pageIndex: 0, prevDigest: null,
    entries: state.ledgerHead.pendingEntries.slice(0, draftEnd), digest: '0'.repeat(64),
  })))) };
  const firstPages = [a, b].map(state => sealLedgerPages(state, options).sealedPages[0]);
  const [bytesA, bytesB] = firstPages.map(page => JSON.stringify(page));
  assert.notEqual(bytesA, bytesB);
  const disk = store(null, options);
  const slot = await disk.open();
  assert.equal(await slot.commit(s), 'saved');
  assert.equal(slot.run.state.ledgerHead.pageCount, 0);
  return { disk, slot, s, a, b, bytesA, bytesB, options, key: hamletPageKey(s.campaignId, 0) };
}

test('a failed root write leaves an orphan that a different live action can replace', async () => {
  const { disk, slot, s, a, b, bytesA, bytesB, key, options } = await competingSeals();
  const before = disk.raw;
  const n = disk.calls.length;
  disk.mock.beforeWrite = key => {
    if (key === WORLDS_SAVE_KEY) throw new DOMException('quota', 'QuotaExceededError');
  };
  assert.equal(await slot.commit(a), 'failed');
  assert.equal(disk.calls[n][0], key);
  assert.equal(disk.calls.at(-1)[0], WORLDS_SAVE_KEY);
  assert.equal(disk.raw, before);
  assert.equal(disk.bytes.get(key), bytesA);
  assert.deepEqual(slot.run.state, s);
  assert.deepEqual(disk.codec.decode(before).run.state, s);
  assert.deepEqual(exportHamletBundle(disk.mock, options).pages, []);

  disk.mock.beforeWrite = null;
  const reopened = await disk.open();
  assert.deepEqual(reopened.run.state, s);
  assert.equal(await reopened.commit(b), 'saved');
  assert.equal(disk.bytes.get(key), bytesB);
  assert.deepEqual(reopened.run.state, sealLedgerPages(b, options).state);
  assert.deepEqual(disk.codec.decode(disk.raw).run.state, reopened.run.state);
  const bundle = exportHamletBundle(disk.mock, options);
  assert.equal(bundle.pages[0], bytesB);
  assert.equal(bundle.pages.length, reopened.run.state.ledgerHead.pageCount);
  assert.ok(verifyHamletBundle(bundle, options));
});

test('two tabs with different seals: the stale tab writes no pages or root, and a referenced page cannot be replaced', async () => {
  const { disk, slot, s, a, b, bytesA, key, options } = await competingSeals();
  const stale = await disk.open();
  assert.deepEqual(stale.run.state, s);
  assert.equal(await slot.commit(a), 'saved');
  const n = disk.calls.length;
  const root = disk.raw;
  assert.equal(disk.bytes.get(key), bytesA);
  assert.equal(await stale.commit(b), 'stale');
  assert.equal(disk.calls.length, n);
  assert.deepEqual(stale.run.state, s);

  // Even an explicit replace may never clobber keys still referenced by the
  // live root. It can start a different campaign with disjoint page keys.
  assert.equal(await slot.commit(b, undefined, undefined, { replace: true }), 'failed');
  assert.equal(disk.calls.length, n);
  assert.equal(disk.raw, root);
  assert.equal(disk.bytes.get(key), bytesA);
  assert.deepEqual(disk.codec.decode(root).run.state, sealLedgerPages(a, options).state);
  assert.ok(verifyHamletBundle(exportHamletBundle(disk.mock, options), options));
  assert.equal(await slot.commit(a), 'failed', 'the same revision cannot settle twice');
});

test('lost, oversized and corrupt page bytes fail closed without recovery writes', async () => {
  const { disk, next, slot } = await pageBoundary();
  assert.equal(await slot.commit(next), 'saved');
  const raw = disk.raw;
  const key = hamletPageKey(next.campaignId, 0);
  const original = disk.bytes.get(key);
  const n = disk.calls.length;
  for (const value of [null, ' '.repeat(800) + original, original.replace(/"digest":"./, '"digest":"!')]) {
    if (value === null) disk.bytes.delete(key);
    else disk.bytes.set(key, value);
    assert.deepEqual(disk.codec.decode(raw), { run: { state: null, recovery: true } });
    assert.throws(() => exportHamletBundle(disk.mock, reducedThreshold), TypeError);
    assert.equal(disk.raw, raw);
    assert.equal(disk.calls.length, n);
  }
  disk.bytes.set(key, original);
  assert.deepEqual(disk.codec.decode(raw).run.state, slot.run.state);
  assert.throws(() => decodeWorldsV6Snapshot(JSON.parse(raw).snapshot), /missing ledger page reader/);
});

test('page packer rejects malformed entries and individual overflow and does not rewrite matching prefixes', () => {
  const input = nextSmall(start());
  assert.deepEqual(sealLedgerPages(input).sealedPages, []);
  assert.throws(() => sealLedgerPages(input, { maxPageBytes: 300 }), /single audit entry/);
  const { sealedPages } = sealLedgerPages(input, { maxPageBytes: 650 });
  assert.ok(sealedPages.length >= 2);
  const [first] = sealedPages;
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.entries[0]));
  const ctx = { campaignId: input.campaignId, expectedIndex: 0, expectedPrevDigest: null };
  assert.deepEqual(verifyLedgerPage(JSON.stringify(first), ctx), first);
  for (const bad of [{ ...first, extras: [] }, { ...first, prevDigest: first.digest }, { ...first, entries: [] }]) {
    assert.throws(() => verifyLedgerPage(bad, ctx), TypeError);
  }
  const malformed = structuredClone(input);
  malformed.ledgerHead.pendingEntries[0].extra = true;
  assert.throws(() => sealLedgerPages(malformed), /unknown field/);
});

test('strict native shapes and economic receipts reject forged HP, gold, loans, claims and duplicate IDs', () => {
  const leg = select(embark(start(), 'kiln', { principal: 10 }));
  const cleared = toCamp(embark(start(), 'f21-3', {}, 'commission'), { deliver: true });
  const cargo = until(embark(start()), s => s.activeLeg.newCargo.length > 0);
  const camp = carryFixture('keepsakes-carry.json');
  function reject(s, mutate) {
    const raw = JSON.parse(serializeHamlet(s));
    mutate(raw);
    assert.throws(() => deserializeHamlet(JSON.stringify(raw)), TypeError);
  }
  for (const change of [s => { s.schema = 'worlds/7'; }, s => { s.rules = '??'; }, s => { s.unknown = 1; },
    s => { s.base.treasury = -1; }, s => { s.base.treasury++; }, s => { s.base.tracks.seal = 4; },
    s => { s.base.hp = -1; }, s => { s.base.linkedJamId = null; }, s => { s.base.core.push(s.base.core[0]); },
    s => { s.base = { ...s.base, ['__proto__']: { polluted: true } }; }]) reject(camp, change);
  for (const change of [s => { s.activeLeg.principalLeft = 201; }, s => { s.activeLeg.earnedLeft++; },
    s => { s.activeLeg.routeFreight = DELIVERY_GOODS.marsh.id; }, s => { s.activeLeg.ownedLoans.cardIds.pop(); },
    s => { s.activeLeg.scene.startRng.state ^= 1; }, s => { s.activeLeg.scene.inputs.push(['play', 'absent', null]); }]) reject(leg, change);
  reject(cargo, s => { s.activeLeg.newCargo.push(s.activeLeg.newCargo[0]); });
  reject(cargo, s => { s.activeLeg.newCargo[0].sourceNodeId = 'marsh:3:1:0'; });
  for (const change of [s => { s.lastReturn.principalReturned = 201; }, s => { s.lastReturn.earnedReturned++; },
    s => { s.lastReturn.keptIds.push(s.lastReturn.keptIds[0]); }, s => { s.lastReturn.keptIds[0] = `${s.lastReturn.legId}:spoil:9999`; },
    s => { s.ledgerHead.pendingEntries.find(e => e.kind === 'return').principalReturned = 33; }]) reject(cleared, change);
  assert.equal(validateHamlet(leg), leg);
  const sparse = structuredClone(camp);
  delete sparse.base.core[1];
  assert.throws(() => validateHamlet(sparse), /sparse array/);
  const huge = JSON.stringify(camp) + '你'.repeat(400_000);
  assert.throws(() => deserializeHamlet(huge), /UTF-8 bytes/);
});
