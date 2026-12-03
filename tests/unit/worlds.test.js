import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  createDefaultWorldRegistry, createWorldRegistry, getWorldPack, listWorldPacks,
  registerWorldPack, validateWorldPack,
} from '../../src/worlds/index.js';
import { STARTER_CARDS, STARTER_DECK, WAYFARER } from '../../src/worlds/starter.js';
import { floor20Base } from '../../src/worlds/floor20-base.js';
import { floor21Kiln } from '../../src/worlds/floor21-kiln.js';
import {
  ACTION_TYPES, CARD_FLAGS, CARD_TYPES, INTENT_TYPES, NODE_TYPES, PHASES, RARITIES,
  STATUS_IDS, TARGET_MODES, TIMED_DEBUFFS, validateBlessingDef, validateCardDef,
  validateEnemyDef, validateEventDef, validateRelicDef,
} from '../../src/engine/types.js';
import { resolveCardDefinition } from '../../src/engine/effects.js';
import { generateTopology } from '../../src/engine/topology.js';
import { quickPack } from '../helpers.js';

test('canonical constants are frozen and timed debuffs exclude combat stats', () => {
  for (const enumeration of [ACTION_TYPES, CARD_FLAGS, CARD_TYPES, INTENT_TYPES, NODE_TYPES, PHASES,
    RARITIES, STATUS_IDS, TARGET_MODES, TIMED_DEBUFFS]) assert.ok(Object.isFrozen(enumeration));
  assert.deepEqual(TIMED_DEBUFFS, ['vulnerable', 'weak', 'frail']);
  assert.equal(STATUS_IDS.POISON, 'poison');
  assert.equal(CARD_FLAGS.UPGRADED, 'upgraded');
  assert.equal(ACTION_TYPES.PLAY_CARD, 'PLAY_CARD');
});

test('Wayfarer has exact starter stats, instances, effects and upgrade stats', () => {
  assert.deepEqual(WAYFARER, {
    id: 'wayfarer', name: 'The Wayfarer', maxHp: 75, gold: 99, maxEnergy: 3, drawPerTurn: 5, maxHandSize: 10,
  });
  assert.deepEqual(STARTER_DECK.map(card => card.cardId),
    [...Array(5).fill('strike'), ...Array(4).fill('defend'), 'breaching-blow']);
  assert.equal(new Set(STARTER_DECK.map(card => card.id)).size, 10);
  assert.ok(STARTER_DECK.every(card => !card.upgraded));
  STARTER_CARDS.forEach(card => validateCardDef(card));
  for (const [card, [cost, base, plus]] of STARTER_CARDS.map((card, i) =>
    [card, [[1, [6], [9]], [1, [5], [8]], [2, [8, 2], [10, 3]]][i]])) {
    assert.equal(card.cost, cost);
    assert.deepEqual(card.effects.map(effect => effect.amount), base);
    const upgraded = resolveCardDefinition(card, true);
    assert.equal(upgraded.name, `${card.name}+`);
    assert.equal(upgraded.flags.upgraded, true);
    assert.deepEqual(upgraded.effects.map(effect => effect.amount), plus);
  }
});

test('default packs validate and the Kiln has all promised content', () => {
  assert.equal(validateWorldPack(floor20Base).name, 'Ashen Crossroads');
  assert.equal(validateWorldPack(floor21Kiln).name, 'Cinder Kiln');
  const { cards, blessings, relics, enemies, events } = floor21Kiln.pools;
  assert.deepEqual([cards.length, blessings.length, relics.length, enemies.normal.length, events.length], [12, 3, 3, 3, 2]);
  assert.deepEqual(enemies.elite.map(encounter => encounter.name), ['Furnace Warden']);
  const boss = enemies.boss[0].enemies[0];
  assert.equal(boss.name, 'The Piston Colossus');
  assert.deepEqual(boss.intents.map(intent => intent.name), ['Guard', 'Charge', 'Heavy Slam']);
  assert.ok(cards.every(card => card.upgrade));
  for (const flag of ['exhaust', 'innate', 'retain', 'ethereal']) assert.ok(cards.some(card => card.flags[flag]));
  for (const status of ['strength', 'vulnerable', 'metallicize', 'thorns']) {
    assert.ok(cards.some(card => card.effects.some(effect => effect.status === status)));
  }
  assert.ok(cards.some(card => card.targetMode === 'all-enemies'));
});

test('World Packs accept opaque optional art paths on backdrops, entries and scene targets', () => {
  const base = structuredClone(floor20Base);
  const kiln = structuredClone(floor21Kiln);
  const { cards, enemies, relics, blessings, events } = kiln.pools;
  kiln.targets = { altar: {}, campfire: {} };
  const entries = [
    base, base.theme, base.topology.nodes[0], kiln, cards[0], cards[0].upgrade,
    enemies.normal[0], enemies.normal[0].enemies[0], relics[0], blessings[0],
    events[0], events[0].choices[0], kiln.targets.altar,
  ];
  entries.forEach((entry, i) => { entry.art = `assets/art/item-${i}.webp`; });
  const [registeredBase, registeredKiln] = createWorldRegistry([base, kiln]);
  assert.deepEqual(registeredBase, base);
  assert.deepEqual(registeredKiln, kiln);
  assert.equal(generateTopology(base).nodes[0].art, base.topology.nodes[0].art);
  assert.equal(resolveCardDefinition(cards[0], true).art, cards[0].upgrade.art);
  for (const entry of entries) {
    const { art } = entry;
    for (const invalid of ['', '  ', null, 2]) {
      entry.art = invalid;
      assert.throws(() => createWorldRegistry([base, kiln]), /\.art: expected nonempty text/);
    }
    entry.art = art;
  }
});

test('registry registration is immutable, isolated, sorted and validates uniqueness', () => {
  const base = createWorldRegistry([floor20Base]);
  const pack = structuredClone(floor21Kiln);
  const full = registerWorldPack(base, pack);
  pack.name = 'Modified';
  assert.equal(listWorldPacks(base).length, 1);
  assert.equal(getWorldPack(full, 21).name, 'Cinder Kiln');
  assert.equal(getWorldPack(full, 'floor21-kiln'), getWorldPack(full, 21));
  assert.equal(getWorldPack(full, 22), undefined);
  assert.ok(Object.isFrozen(getWorldPack(full, 21).pools.cards[0]));
  const unsorted = createWorldRegistry([floor21Kiln, floor20Base]);
  assert.deepEqual(listWorldPacks(unsorted).map(pack => pack.floor), [20, 21]);
  assert.deepEqual(full, createDefaultWorldRegistry());
  assert.throws(() => registerWorldPack(full, pack), /duplicate/);
  assert.throws(() => registerWorldPack(full, { ...quickPack(22), id: 'floor21-kiln' }), /duplicate/);
  const collision = quickPack(22);
  collision.pools.cards[0].id = 'strike';
  assert.throws(() => registerWorldPack(full, collision), /registry card IDs/);
});

test('definition validators reject malformed cards, status keys, intents, hooks and events', () => {
  const pools = floor21Kiln.pools;
  assert.throws(() => validateCardDef({ ...pools.cards[0], cost: -1 }), /cost/);
  assert.throws(() => validateCardDef({ ...pools.cards[0], flags: { mystery: true } }), /unknown field/);
  assert.throws(() => validateCardDef({ ...pools.cards[0], targetMode: 'none' }), /target mode/);
  assert.throws(() => validateRelicDef({ ...pools.relics[0], hooks: { onAttack: [] } }), /unknown field/);
  assert.throws(() => validateBlessingDef({ ...pools.blessings[0], scope: 'forever' }), /scope/);
  const enemy = pools.enemies.boss[0].enemies[0];
  assert.throws(() => validateEnemyDef({ ...enemy, maxHp: 0 }), /maxHp/);
  assert.throws(() => validateEnemyDef({ ...enemy, statuses: { stun: 1 } }), /unknown field/);
  assert.throws(() => validateEnemyDef({ ...enemy, intents: [{ type: 'attack', name: 'Bad', effects: [] }] }), /intent type/);
  assert.throws(() => validateEventDef({ ...pools.events[0], choices: [] }), /choices/);
  assert.throws(() => validateEventDef({ ...pools.events[0], choices: Array(2).fill(pools.events[0].choices[0]) }), /duplicate/);
});

test('World Pack strict schema rejects incomplete pools and dangling cross-references', () => {
  function corrupt(change, err) {
    const pack = structuredClone(floor21Kiln);
    change(pack);
    assert.throws(() => validateWorldPack(pack), err);
  }
  corrupt(p => p.pools.cards.pop(), /12/);
  corrupt(p => delete p.pools.cards[0].upgrade, /upgradeable/);
  corrupt(p => p.topology.slots.combat.push('unknown-fight'), /slots.combat/);
  corrupt(p => p.theme.palette.background = 'red', /RRGGBB/);
  corrupt(p => p.pools.events[0].choices[0].effects.push({ type: 'card', cardId: 'absent' }), /cardId/);
  corrupt(p => p.pools.enemies.normal[0].enemies[0].intents.push({
    type: 'summon', name: 'Call', effects: [{ type: 'summon', enemyId: 'absent' }],
  }), /unknown summon/);
  assert.throws(() => validateWorldPack({ ...floor20Base, topology: { type: 'full-mesh', nodes: [] } }), /nodes/);
});

test('engine and packs use neither browser imports nor browser globals', async () => {
  const root = new URL('../../src/', import.meta.url);
  const entries = (await readdir(root, { recursive: true }))
    .filter(path => /^(engine|worlds)\/.*\.(?:m?js|cjs)$/.test(path));
  assert.ok(entries.length >= 11);
  for (const path of entries) {
    const source = await readFile(new URL(path, root), 'utf8');
    assert.doesNotMatch(source, /\b(?:window|document|localStorage|navigator|HTMLElement)\b/, path);
    assert.doesNotMatch(source, /\bimport\s*\(/, `Dynamic import in ${path}`);
    const imports = source.matchAll(/^\s*(?:import\s+|export\s+[\s*{])(?:[^;'"()]*?\bfrom\s*)?['"]([^'"]+)['"]/gm);
    for (const [, specifier] of imports) {
      assert.ok(specifier.startsWith('.'), `External import in ${path}: ${specifier}`);
      const target = new URL(specifier, new URL(path, root)).href;
      assert.ok(['engine/', 'worlds/'].some(dir => target.startsWith(new URL(dir, root).href)), target);
    }
  }
});
