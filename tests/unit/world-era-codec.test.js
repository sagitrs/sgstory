import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { CLIMB_EVENTS } from '../../src/engine/world-climb-events.js';
import { dispatchWorldsV4 } from '../../src/engine/world-climb.js';
import { decodeWorldsV4Snapshot, serializeClimb } from '../../src/engine/world-climb-serialize.js';
import { currentRoom, resolveWorldVerb } from '../../src/engine/world-v3.js';
import { serializeWorlds as serializeV3 } from '../../src/engine/world-v3-serialize.js';
import { inspectEraPlay } from '../../src/engine/world-era-combat.js';
import { generateEraMap } from '../../src/engine/world-era-map.js';
import { createEra, currentEraEvent, currentEraNode, eraReachable, eraReward, hasEraKilnSenateSeat, resolveEraVerb } from '../../src/engine/world-era.js';
import { decodeWorldsV5Snapshot, deserializeEra, dispatchWorldsV5, ERA_SNAPSHOT_LIMIT, serializeEra } from '../../src/engine/world-era-serialize.js';
import { BOX, CLASP, FREQUENCY_JAM, LAB_RARES, RING_RARES } from '../../src/worlds/era-items.js';
import { CIPHER_STRIP, MAX_ERA_INPUTS } from '../../src/worlds/era-rules.js';
import { openCoordinatedWorldsClimbSlot, worldsClimbCodec } from '../../src/ui/worlds-climb-storage.js';
import { openCoordinatedWorldsEraSlot, WORLDS_SAVE_KEY, worldsEraCodec } from '../../src/ui/worlds-era-storage.js';
import { climbAction, fightAction } from '../fixtures/world-climb-policy.js';
import { end, eraAction, eraFightAction, stamp, step, verb } from '../fixtures/world-era-policy.js';

const lastRow = s => s.visits.at(-1).rows.at(-1);
const advance = (s, action, record) => dispatchWorldsV5(s, stamp(campaign(s), action), undefined, record);
const campaign = s => s.mode === 'bridge4' ? campaign(s.v4) : s.mode === 'bridge' ? s.v3 : s;
const play = (card, targetId = null) => ({ type: 'PLAY_CARD', cardInstanceId: card.id, targetId });
const node = s => currentEraNode(s);
const at = (s, world, star, r, kind = 'node') => s.scene.kind === kind && node(s)?.world === world && node(s)?.star === star && s.scene.r === r;
const select = (s, index = 0) => verb('select-node', eraReachable(s)[index].id);
const fight = (s, policy = eraFightAction) => follow(s, s => s.scene.kind !== 'fight', policy);
const choose = (s, id, selection) => verb(id, currentEraEvent(s).choices.find(choice => choice.id === id).target, selection);
const used = (s, choice) => s.visits.some(v => v.rows.some(row => row.ops.some(op => op[0] === 'event' && op[1] === choice)));

function follow(s, done, policy = eraAction) {
  for (let i = 0; i < 1200; i++) {
    if (done(s)) return s;
    assert.notEqual(s.scene.kind, 'previewBoundary', 'passed checkpoint');
    s = step(s, policy(s));
  }
  assert.fail(`checkpoint not reached: ${s.seed}/${s.scene.kind}`);
}
function checkpoint(s, actions = []) {
  const bytes = serializeEra(s);
  let copy = deserializeEra(bytes);
  assert.deepEqual(copy, s);
  assert.equal(serializeEra(copy), bytes);
  for (const input of actions) {
    const action = typeof input === 'function' ? input(s) : input;
    const [a, b] = [[], []];
    s = advance(s, action, op => a.push(op));
    copy = advance(copy, action, op => b.push(op));
    assert.deepEqual(a, b);
    assert.equal(serializeEra(s), serializeEra(copy));
  }
  return s;
}
function reject(s, cases) {
  const bytes = serializeEra(s);
  for (const [name, mutate, reason] of cases) {
    const raw = JSON.parse(bytes);
    mutate(raw);
    assert.throws(() => deserializeEra(JSON.stringify(raw)), reason ?? TypeError, name);
  }
}
function door(s, id, star) {
  const reachable = eraReachable(s);
  if (reachable[0]?.type !== 'event' || reachable[0]?.world !== 'kiln' || reachable[0].star !== star) return;
  const row = generateEraMap(s.seed, 'kiln', star).rows[reachable[0].r - 1];
  const match = row.find(n => n.contentId === id);
  if (match) return verb('select-node', match.id);
}
const approach = (s, id, star) => follow(s, s => currentEraEvent(s)?.id === id, s => door(s, id, star) ?? eraAction(s));
const stage = witness => s => eraAction(s, { witness });

const fixtures = version => {
  const directory = new URL(`../fixtures/worlds-v${version}/`, import.meta.url);
  return readdirSync(directory).filter(file => file.endsWith('.json')).sort().map(name => [name, readFileSync(new URL(name, directory), 'utf8')]);
};
const fixture = name => fixtures(4).find(([file]) => file === `${name}.json`)[1];
const envelope = snapshot => JSON.stringify({ revision: '1-2-3-4', snapshot });
function keyed(initial = null) {
  let raw = initial, writes = 0, meta, queued = Promise.resolve();
  const storage = {
    getItem(key) { assert.equal(key, WORLDS_SAVE_KEY); return raw; },
    setItem(key, bytes) { assert.equal(key, WORLDS_SAVE_KEY); raw = bytes; writes++; },
  };
  const exclusive = task => {
    const turn = queued.then(() => task(meta, next => { meta = next; }));
    queued = turn.catch(() => {});
    return turn;
  };
  return { get raw() { return raw; }, get writes() { return writes; }, open: () => openCoordinatedWorldsEraSlot(storage, exclusive),
    open4: () => openCoordinatedWorldsClimbSlot(storage, exclusive) };
}
function v3Action(s) {
  const { kind, world } = s.scene;
  if (kind === 'sceneCombat' || kind === 'duel') return fightAction(s);
  if (kind === 'room') {
    const cipher = currentRoom(s)?.choices?.decrypt;
    if (cipher && !s.items.includes(CIPHER_STRIP)) return verb('decrypt', cipher.targetId, 'short-short-long');
    return verb('pass');
  }
  assert.equal(kind, 'endpoint');
  const id = world === 'kiln' ? 'colossus' : 'sovereign';
  return resolveWorldVerb(s, 'attack', id).allowed ? verb('attack', id) : verb('duel', id);
}
const v4Action = s => s.mode === 'bridge' ? v3Action(s.v3) : climbAction(s, { events: CLIMB_EVENTS });

// All captures are produced by the pinned writers; preview used every draft,
// both card slots in each shop, and four permanent-card door outcomes.
test('all 22 historical captures validate, load without writes, and continue under their pinned writers to a safe carry', async () => {
  const counts = [];
  for (const version of [1, 2, 3, 4]) {
    const files = fixtures(version);
    counts.push(files.length);
    for (const [name, snapshot] of files) {
      const label = `v${version}/${name}`;
      const raw = envelope(snapshot);
      const store = keyed(raw);
      const slot = await store.open();
      const { state: old, migration } = decodeWorldsV4Snapshot(snapshot);
      assert.ok(!slot.run.recovery, label);
      assert.deepEqual(slot.run.migration, migration, label);
      assert.equal(store.raw, raw, label);
      assert.equal(store.writes, 0, label);
      let s = slot.run.state, expected = old;
      assert.equal(campaign(s).revision, campaign(old).revision, label);
      if (version === 4) assert.equal(serializeClimb(old), snapshot.trimEnd(), label);
      if (name === 'extracted-route.json') { assert.equal(old.scene.kind, 'base'); assert.equal(s.mode, 'bridge4'); }
      if (name === 'pending-draft.json') { assert.equal(old.scene.kind, 'reward'); assert.equal(s.mode, 'bridge4'); }
      if (name === 'shop.json') assert.throws(() => advance(s, verb('buy', 'good')), /soldStockSlot/);
      let n = 0;
      while (s.mode !== 'eras') {
        assert.ok(++n < 250, label);
        const direct = s.mode === 'bridge';
        const action = v4Action(expected);
        const cmd = stamp(campaign(s), action);
        const reports = [[], []];
        const oldNext = dispatchWorldsV4(expected, cmd, undefined, op => reports[0].push(op));
        const next = advance(s, action, op => reports[1].push(op));
        assert.deepEqual(reports[1], reports[0], label);
        const pinned = direct ? serializeV3(oldNext.mode === 'bridge' ? oldNext.v3 : oldNext.origin.v3) : serializeClimb(oldNext);
        assert.equal(serializeEra(next), pinned, label);
        assert.equal(await slot.commit(next), 'saved', label);
        s = (await store.open()).run.state;
        assert.deepEqual(s, next, label);
        assert.equal(store.writes, n, label);
        expected = oldNext;
      }
      assert.deepEqual(s.origin, { kind: 'carry4', boundary: expected }, label);
      for (const field of ['campaignId', 'revision', 'hp', 'gold', 'deck', 'nextCardId', 'items', 'seed', 'heroId']) {
        assert.deepEqual(s[field], expected[field], `${label}/${field}`);
      }
      assert.deepEqual(s.visits, [], label);
      assert.deepEqual(s.stars, expected.chaosByWorld, label);
      if (s.stars.kiln === 0 && s.items.includes(CIPHER_STRIP)) assert.ok(hasEraKilnSenateSeat(s), label);
      const published = checkpoint(s, [s.scene.kind === 'base' ? verb('enter') : verb('extract')]);
      assert.equal(await slot.commit(published), 'saved', label);
      assert.equal(store.writes, n + 1, label);
      assert.equal(JSON.parse(JSON.parse(store.raw).snapshot).schema, 'worlds/5');
    }
  }
  assert.deepEqual(counts, [5, 4, 6, 7]);
});

test('legacy Senate seat and spent service persist; district addresses do not mint old pay or quest items', () => {
  const s = decodeWorldsV5Snapshot(fixture('order-stop')).state;
  assert.deepEqual(s.scene, { kind: 'district', world: 'kiln', address: null });
  assert.ok(s.origin.boundary.floors.kiln.stopServiceUsed);
  assert.ok(hasEraKilnSenateSeat(s));
  const lab = checkpoint(s, [verb('address', 'central-lab')]);
  assert.equal(resolveEraVerb(lab, 'decode', 'old-researcher').allowed, false);
  assert.equal(resolveEraVerb(lab, 'talk', 'old-researcher').command, null);
  const repaired = checkpoint(lab, [verb('address', 'cold-anvil'), verb('mend', 'senior-apprentice', { upgrade: ['card-2'] })]);
  assert.equal(repaired.gold, s.gold);
  assert.deepEqual(repaired.items, s.items);
  assert.ok(hasEraKilnSenateSeat(repaired));
  reject(repaired, [
    ['unsafe carry', s => { s.origin.boundary = JSON.parse(fixture('pending-draft')); }, /safe w4 boundary/],
    ['carry seed mismatch', s => { s.seed++; }, /identity/],
    ['carried service flag removed', s => { delete s.origin.boundary.floors.kiln.stopServiceUsed; }],
    ['invented legacy trip pay', s => { s.gold += 60; }],
  ]);
});

test('native mid-Clasp and mid-stun replay exact opening, HP, combat effects, and continuation', () => {
  const clasp = follow(createEra(), s => s.scene.kind === 'fight' && s.items.includes(CLASP), stage('blueprint'));
  const first = follow(clasp, s => s.scene.kind === 'fight' && s.scene.sidecar.firstAttackUsed, eraFightAction);
  checkpoint(first, [eraFightAction, eraFightAction]);
  const stun = follow(createEra(), s => s.scene.sidecar?.stunTarget, stage('custody'));
  assert.ok(stun.items.includes(BOX));
  const target = stun.scene.combat.enemies.find(e => e.id === stun.scene.sidecar.stunTarget);
  assert.notEqual(target.definition.intents[target.intentIndex].name, 'Stunned');
  const resumed = checkpoint(stun, [end, eraFightAction]);
  assert.equal(resumed.scene.sidecar?.stunTarget ?? null, null);
  assert.deepEqual(Object.keys(JSON.parse(serializeEra(stun)).scene), ['kind', 'visit', 'r', 'entryHP', 'startRng', 'inputs']);
  reject(stun, [
    ['masked enemy', s => { s.scene.combat = { enemies: [{ definition: { intents: [{ type: 'wait', name: 'Stunned' }] } }] }; }, /unknown field combat/],
    ['editable stun target', s => { s.scene.stunTarget = 'enemy-1'; }, /unknown field stunTarget/],
    ['editable first Attack flag', s => { s.scene.firstAttackUsed = true; }, /unknown field firstAttackUsed/],
    ['editable sidecar', s => { s.scene.sidecar = { stunTarget: null, firstAttackUsed: false }; }, /unknown field sidecar/],
    ['derived RNG', s => { s.scene.startRng.state ^= 1; }, /RNG/],
    ['discarded prefix', s => { s.scene.inputs.unshift(['play', 'card-999', null]); }, /era play/],
    ['entry above maximum', s => { s.scene.entryHP = s.maxHP + 1; }],
    ['shown HP edit', s => { s.hp--; }, /live fight HP|expected integer/],
    ['orphan Jam', s => { s.items = s.items.filter(id => id !== BOX); }],
  ]);
  const edited = structuredClone(stun);
  edited.scene.sidecar.stunTarget = null;
  assert.throws(() => serializeEra(edited), /runtime fight differs/);
});

test('equipped Jam still rejects non-Furnace-kin in the validated prefix and rival assists are not interchangeable', () => {
  const withBox = s => s.items.includes(BOX);
  const carryBox = s => s.scene.kind === 'district' ? verb('next-floor') :
    s.scene.kind === 'map' && eraReachable(s)[0]?.world === 'marsh' && eraReachable(s)[0].r === 2 ? select(s, 1) : eraAction(s);
  const construct = follow(createEra(), s => s.scene.kind === 'fight' && withBox(s) && s.scene.combat.enemies[0].definition.id === 'alchemist-construct', carryBox);
  const checkNonFurnace = s => {
    const jam = [...s.scene.combat.hand, ...s.scene.combat.drawPile].find(c => c.cardId === FREQUENCY_JAM.id);
    assert.ok(jam);
    s = follow(s, s => s.scene.combat?.hand.some(c => c.id === jam.id), () => end);
    checkpoint(s);
    assert.match(inspectEraPlay(s.scene, jam.id, 'enemy-1').reason, /No unstunned Furnace-kin target/);
    reject(s, [['non-Furnace-kin target', wire => {
      wire.scene.inputs.push(['play', jam.id, 'enemy-1']); wire.revision++;
    }, /No unstunned Furnace-kin target/]]);
  };
  checkNonFurnace(construct);
  const clinker = follow(createEra(), s => s.scene.kind === 'fight' && withBox(s) &&
    s.scene.combat.enemies[0].definition.id === 'clinker-red', eraAction);
  checkNonFurnace(clinker);
  const toll = approach(createEra(), 'ironback-toll', 2);
  const scout = step(toll, verb('attack', 'rebel-scout'));
  const iron = step(toll, verb('attack', 'ironback'));
  checkpoint(scout, [play(scout.scene.combat.hand[0])]);
  reject(scout, [['opposite assist', s => {
    s.scene.inputs.push(['play', iron.scene.combat.hand[0].id, 'enemy-1']); s.revision++;
  }, /era play/]]);
});

test('multi-pick receipts and both countdown terminals leave permanent allocator gaps', () => {
  const repair = approach(createEra(), 'patchwork-repairman', 3);
  const combo = checkpoint(repair, [choose(repair, 'refit', { remove: ['card-1'], upgrade: ['card-2'] })]);
  assert.ok(!combo.deck.some(c => c.id === 'card-1'));
  assert.ok(combo.deck.find(c => c.id === 'card-2').upgraded);
  reject(combo, [['same instance', s => { lastRow(s).ops[0][2].upgrade = ['card-1']; }]]);
  const monument = approach(combo, 'monument-of-patches', 1);
  const remove = monument.deck.filter(c => c.cardId === 'strike').slice(0, 2).map(c => c.id);
  const stripped = checkpoint(monument, [choose(monument, 'strip-cards', { remove })]);
  assert.equal(stripped.hp, monument.hp - 10);
  assert.equal(stripped.nextCardId, monument.nextCardId);
  reject(stripped, [['duplicate removals', s => { lastRow(s).ops[0][2].remove[1] = remove[0]; }, /invalid event selection/]]);
  const hearth = approach(stripped, 'orphan-hearth', 1);
  const offered = resolveEraVerb(hearth, 'learn-rare', 'mira').offers;
  assert.equal(offered.length, 3);
  const learned = checkpoint(hearth, [choose(hearth, 'learn-rare', { pick: offered[2].id })]);
  assert.equal(learned.deck.at(-1).cardId, offered[2].id);
  const manual = approach(createEra(), 'last-manual', 1);
  const upgrade = manual.deck.filter(c => !c.upgraded && c.cardId === 'strike').slice(0, 2).map(c => c.id);
  assert.equal(upgrade.length, 2);
  checkpoint(manual, [choose(manual, 'study', { upgrade })]);

  const researcher = approach(createEra(), 'researcher', 3);
  const drink = step(researcher, choose(researcher, 'drink'));
  const curse = drink.deck.at(-1).id;
  const counts = s => s.deck.find(c => c.id === curse)?.combatsRemaining;
  const first = follow(drink, s => counts(s) === 1);
  const second = follow(first, s => s.scene.kind === 'fight' && step(s, eraFightAction(s)).scene.kind === 'reward');
  const expired = checkpoint(second, [eraFightAction]);
  assert.equal(counts(expired), undefined);
  assert.equal(expired.nextCardId, second.nextCardId);
  const drafted = checkpoint(expired, [verb('draft', null, eraReward(expired)[0])]);
  assert.ok(!drafted.deck.some(c => c.id === curse));
  assert.equal(drafted.deck.at(-1).id, `card-${expired.nextCardId}`);
  reject(expired, [['revived curse', s => { s.deck.push(second.deck.find(c => c.id === curse)); }]]);
});

test('opaque retreat/defeat closure preserves the locked row and cannot retick a countdown there', () => {
  const researcher = approach(createEra(), 'researcher', 3);
  const drink = step(researcher, choose(researcher, 'drink'));
  const start = follow(drink, s => s.scene.kind === 'fight');
  const lost = checkpoint(fight(start, () => end));
  assert.equal(lastRow(lost).firstTerminal, 'defeat');
  assert.equal(lost.hp, lost.maxHP);
  const curse = s => s.deck.find(c => c.cardId === 'hungover');
  const counted = curse(lost);
  assert.equal(counted.combatsRemaining, 1);
  const retry = checkpoint(lost, [verb('enter'), select]);
  const damaged = follow(retry, s => s.hp < retry.hp, () => end);
  const extracted = checkpoint(damaged, [verb('extract')]);
  assert.equal(extracted.hp, damaged.hp);
  assert.deepEqual(curse(extracted), counted);
  const same = checkpoint(extracted, [verb('enter'), select]);
  const won = checkpoint(fight(same));
  assert.deepEqual(curse(won), counted);
  reject(won, [['relabelled first terminal after a loss', s => { lastRow(s).firstTerminal = null; }]]);
});

test('signed reversal, combined freight, archived Duel and first-pay custody round-trip', () => {
  const first = follow(createEra(), s => at(s, 'kiln', 3, 11), s => eraAction(s, { policy: 'deliver' }));
  const paid = step(first, verb('deliver', 'crown-anvil'));
  const reversed = follow(paid, s => s.scene.kind === 'reward' && s.stars.kiln === 3);
  const archive = checkpoint(reversed, [verb('draft', null, eraReward(reversed)[0])]);
  const freight = checkpoint(archive, [verb('freight', 'sealed-forge-core'), verb('extract'), verb('enter'), verb('deliver', 'crown-anvil')]);
  const combined = checkpoint(archive, [verb('deliver', 'crown-anvil')]);
  assert.deepEqual(freight.visits, combined.visits);
  const duel = checkpoint(combined, [verb('attack', 'colossus'), eraFightAction]);
  const won = checkpoint(fight(duel));
  assert.equal(won.stars.kiln, 3);
  assert.equal(won.gold, combined.gold);
  assert.deepEqual(won.items, combined.items);
  assert.equal(won.visits.at(-1).kind, 'transit');
  reject(won, [
    ['transit loot', s => { s.gold += 64; }],
    ['repeat travel pay', s => { s.gold += 60; }],
    ['repeat cache', s => { s.items.push('slag-apron'); }],
    ['transit boss draft', s => { lastRow(s).ops.push(['draft', null]); }],
    ['out-of-order visits', s => { [s.visits[0], s.visits[1]] = [s.visits[1], s.visits[0]]; }],
  ]);
});

test('district linked pairs, rare uniqueness, max HP and strip are derived, not saved authority', () => {
  const fresh = createEra();
  reject(fresh, [
    ['unowned Box and Jam', s => { s.items.push(BOX); s.deck.push({ id: `card-${s.nextCardId++}`, cardId: FREQUENCY_JAM.id, upgraded: false }); }],
    ['forged max HP', s => { s.maxHP++; }], ['invented strip', s => { s.items.push(CIPHER_STRIP); }],
    ['extra field', s => { s.senateSeat = true; }], ['bad revision', s => { s.revision = -1; }],
  ]);
  const paid = follow(fresh, s => used(s, 'return-ring'), stage('custody'));
  assert.ok(LAB_RARES.filter(id => paid.items.includes(id)).length === 2 && RING_RARES.every(id => paid.items.includes(id)));
  const labIndex = paid.visits.findIndex(v => v.address === 'central-lab');
  reject(checkpoint(paid), [
    ['duplicate Rare', s => { const ids = LAB_RARES.filter(id => s.items.includes(id)); s.items[s.items.indexOf(ids[0])] = ids[1]; }, /duplicate/],
    ['spent district slot', s => { s.visits.push(structuredClone(s.visits[labIndex])); }],
    ['missing strip', s => { s.items = s.items.filter(id => id !== CIPHER_STRIP); }],
  ]);
});

test('largest old carry, UTF-8 bound and 1,024th accepted input safe retreat', () => {
  const start = performance.now();
  const carried = decodeWorldsV5Snapshot(fixture('preview')).state;
  assert.equal(carried.deck.length, 32);
  checkpoint(carried, [verb('extract'), verb('travel', 'preview')]);
  const stall = s => {
    const { combat } = s.scene;
    const target = combat.enemies[0].hp > 0 && 'enemy-1';
    const strike = target && combat.hand.find(c => c.cardId === 'strike' && !inspectEraPlay(s.scene, c.id, target).reason);
    const defend = combat.hand.find(c => c.cardId === 'defend' && !inspectEraPlay(s.scene, c.id, null).reason);
    return strike ? play(strike, target) : defend ? play(defend) : end;
  };
  let s = step(createEra({ seed: 4 }), verb('enter'));
  s = step(s, select(s));
  s = follow(s, s => s.scene.inputs?.length === MAX_ERA_INPUTS - 1, stall);
  const size = new TextEncoder().encode(serializeEra(s)).length;
  assert.ok(size < ERA_SNAPSHOT_LIMIT);
  const retreated = checkpoint(s, [stall]);
  assert.equal(retreated.scene.kind, 'base');
  assert.deepEqual(retreated.visits, s.visits);
  assert.equal(retreated.gold, s.gold);
  assert.equal(retreated.revision, s.revision + 1);
  reject(s, [['input overflow', s => { s.scene.inputs.push(['end']); s.revision++; }]]);
  const small = serializeEra(createEra());
  assert.deepEqual(deserializeEra(small.padEnd(ERA_SNAPSHOT_LIMIT)), createEra());
  assert.throws(() => deserializeEra(small.padEnd(ERA_SNAPSHOT_LIMIT + 1)), /1 MiB/);
  const multibyte = JSON.stringify({ ...createEra(), extra: '炉'.repeat(350000) });
  assert.ok(multibyte.length < ERA_SNAPSHOT_LIMIT);
  assert.throws(() => decodeWorldsV5Snapshot(multibyte), /1 MiB/);
  console.log(`ERA codec stress: ${s.scene.inputs.length} live inputs, turn ${s.scene.combat.turn}, ${size} UTF-8 bytes, ` +
    `32-card carry ${serializeEra(carried).length} bytes, ${(performance.now() - start).toFixed(1)}ms`);
});

test('coordinated storage excludes stale old and new tabs and preserves last good bytes on encode failure', async () => {
  const raw = envelope(fixture('order-stop'));
  for (const oldFirst of [true, false]) {
    const store = keyed(raw);
    const [old, era] = await Promise.all([store.open4(), store.open()]);
    const oldNext = dispatchWorldsV4(old.run.state, stamp(old.run.state, verb('extract')));
    const newNext = advance(era.run.state, verb('address', 'cold-anvil'));
    assert.equal(await (oldFirst ? old.commit(oldNext) : era.commit(newNext)), 'saved');
    assert.equal(await (oldFirst ? era.commit(newNext) : old.commit(oldNext)), 'stale');
    assert.equal(store.writes, 1);
  }
  const store = keyed(worldsEraCodec.encode(createEra()));
  const [a, b] = await Promise.all([store.open(), store.open()]);
  const next = advance(a.run.state, verb('enter'));
  assert.equal(await a.commit({ ...next, gold: 3000 }), 'failed');
  assert.equal(await a.commit({ ...next, revision: 9 }), 'failed');
  assert.equal(store.writes, 0);
  assert.deepEqual((await Promise.all([a.commit(next), b.commit(next)])).sort(), ['saved', 'stale']);
  assert.equal(store.writes, 1);
  for (const raw of ['not JSON', envelope('{"schema":"worlds/5"}'), JSON.stringify({ revision: '4294967296-2-3-4', snapshot: serializeEra(createEra()) })]) {
    const corrupt = keyed(raw);
    const slot = await corrupt.open();
    assert.deepEqual(slot.run, { state: null, recovery: true });
    assert.equal(await slot.commit(createEra()), 'recovery');
    assert.equal(corrupt.raw, raw);
    assert.equal(await slot.commit(createEra(), undefined, undefined, { replace: true }), 'saved');
    assert.equal(corrupt.writes, 1);
  }
  const old = worldsClimbCodec.decode(raw);
  assert.equal(old.run.state.mode, 'climb');
});
