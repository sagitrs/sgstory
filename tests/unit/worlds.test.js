import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  createDefaultWorldRegistry, createHeroRegistry, createWorldRegistry, DEFAULT_HERO_ID, getClassCards, getHeroClass,
  getWorldPack, listHeroClasses, listUnlockedHeroClasses, listWorldPacks, registerWorldPack, validateWorldPack,
} from '../../src/worlds/index.js';
import { SHARED_STARTER_CARDS } from '../../src/worlds/starter.js';
import { floor20Base } from '../../src/worlds/floor20-base.js';
import { floor21Kiln } from '../../src/worlds/floor21-kiln.js';
import { floor22Marsh } from '../../src/worlds/floor22-marsh.js';
import { floor23Spire } from '../../src/worlds/floor23-spire.js';
import {
  ACTION_TYPES, CARD_FLAGS, CARD_TYPES, INTENT_TYPES, NODE_TYPES, PHASES, RARITIES,
  STATUS_IDS, TARGET_MODES, TIMED_DEBUFFS, validateBlessingDef, validateCardDef,
  validateEnemyDef, validateEventDef, validateHeroClass, validateRelicDef,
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

test('both unlocked hero classes have exact starter stats and upgradeable starters', () => {
  assert.equal(DEFAULT_HERO_ID, 'warrior');
  assert.deepEqual(listHeroClasses().map(hero => hero.id), ['warrior', 'rogue']);
  assert.deepEqual(listUnlockedHeroClasses(), listHeroClasses());
  assert.ok(Object.isFrozen(listHeroClasses()));
  assert.equal(getHeroClass('unknown'), undefined);
  assert.equal(getClassCards('unknown'), undefined);
  const starters = {
    strike: [1, 'attack', 'single-enemy', [['attack', 6]], [9]],
    defend: [1, 'skill', 'self', [['block', 5]], [8]],
    'breaching-blow': [2, 'attack', 'single-enemy', [['attack', 8], ['vulnerable', 2]], [10, 3]],
    neutralize: [0, 'attack', 'single-enemy', [['attack', 3], ['weak', 1]], [4, 2]],
    'smoke-step': [1, 'skill', 'single-enemy', [['block', 7], ['weak', 1]], [10, 2]],
  };
  for (const [id, name, maxHp, defends, signature] of [
    ['warrior', 'Warrior', 80, 4, ['breaching-blow']],
    ['rogue', 'Rogue', 70, 5, ['neutralize', 'smoke-step']],
  ]) {
    const { starterCards, starterDeck, classCards, art, ...stats } = getHeroClass(id);
    assert.deepEqual(stats, { id, name, maxHp, defaultUnlocked: true, gold: 99, maxEnergy: 3, drawPerTurn: 5, maxHandSize: 10 });
    assert.equal(art, `./assets/art/heroes/${id}.webp`);
    assert.equal(getClassCards(id), classCards);
    assert.deepEqual(starterCards.slice(0, 2), SHARED_STARTER_CARDS);
    assert.deepEqual(starterCards.map(card => card.id), ['strike', 'defend', ...signature]);
    assert.deepEqual(starterDeck, [...Array(5).fill('strike'), ...Array(defends).fill('defend'), ...signature]
      .map((cardId, i) => ({ id: `card-${i + 1}`, cardId, upgraded: false })));
    for (const card of starterCards) {
      const [cost, type, target, effects, plus] = starters[card.id];
      assert.equal(card.pool, 'starter');
      assert.equal(card.heroId, signature.includes(card.id) ? id : undefined);
      assert.deepEqual([card.cost, card.type, card.targetMode], [cost, type, target]);
      assert.deepEqual(card.effects.map(effect => [effect.status ?? effect.type, effect.amount]), effects);
      assert.ok(card.effects.filter(effect => effect.type === 'status').every(effect => effect.target === 'target'));
      assert.deepEqual(resolveCardDefinition(card, true).effects.map(effect => effect.amount), plus);
    }
  }
});

test('both class pools support three archetype lanes and meaningful upgrades', () => {
  for (const hero of listHeroClasses()) {
    const cards = getClassCards(hero.id);
    const effects = cards.flatMap(card => card.effects);
    assert.equal(validateHeroClass(hero), hero);
    assert.equal(cards.length, 18);
    assert.deepEqual(['common', 'uncommon', 'rare'].map(rarity => cards.filter(card => card.rarity === rarity).length), [9, 6, 3]);
    assert.ok(Object.isFrozen(cards[0].effects[0]));
    for (const card of cards) {
      assert.equal(card.pool, 'class');
      assert.equal(card.heroId, hero.id);
      const { effects, cost } = resolveCardDefinition(card, true);
      assert.notDeepEqual({ effects, cost }, { effects: card.effects, cost: card.cost }, card.id);
    }
    assert.ok(effects.some(effect => effect.hits === 4));
    const statuses = hero.id === 'warrior' ? ['strength', 'ritual', 'vulnerable', 'metallicize', 'thorns'] :
      ['poison', 'weak', 'dexterity', 'thorns'];
    for (const status of statuses) assert.ok(effects.some(effect => effect.status === status), status);
    if (hero.id === 'rogue') {
      assert.ok(cards.some(card => card.flags.retain));
      assert.ok(cards.some(card => card.flags.innate && card.flags.exhaust));
      assert.ok(cards.some(card => card.cost === 0 && card.effects.some(effect => effect.type === 'draw')));
    }
    const corrupt = structuredClone(hero);
    corrupt.classCards.filter(card => card.rarity === 'rare').slice(1).forEach(card => { card.rarity = 'uncommon'; });
    assert.throws(() => validateHeroClass(corrupt), /at least 2 rare/);
  }
});

test('hero registry permits identical shared starters but rejects all other collisions', () => {
  const [warrior, rogue] = structuredClone(listHeroClasses());
  const registry = createHeroRegistry([warrior, rogue]);
  assert.deepEqual(registry, listHeroClasses());
  assert.ok(Object.isFrozen(registry[1].starterCards[0]));
  assert.throws(() => createHeroRegistry([warrior, warrior]), /registry hero IDs/);
  const altered = structuredClone(rogue);
  altered.starterCards[0].effects[0].amount++;
  assert.throws(() => createHeroRegistry([warrior, altered]), /duplicate ID strike/);
  const wrongOwner = structuredClone(rogue);
  wrongOwner.starterCards[2].heroId = 'warrior';
  assert.throws(() => createHeroRegistry([warrior, wrongOwner]), /invalid starter origin/);
  rogue.classCards[0].id = warrior.classCards[0].id;
  assert.throws(() => createHeroRegistry([warrior, rogue]), /duplicate ID grit/);
});

test('default registry has all four playable packs and globally unique content', () => {
  const registry = createDefaultWorldRegistry();
  assert.deepEqual(registry, [floor20Base, floor21Kiln, floor22Marsh, floor23Spire]);
  assert.equal(validateWorldPack(registry[0]).name, 'Ashen Crossroads');
  const heroCards = listHeroClasses().flatMap(hero => [
    ...hero.starterCards.filter(card => card.heroId !== undefined), ...hero.classCards,
  ]);
  const entries = [...registry, ...SHARED_STARTER_CARDS, ...heroCards, ...floor20Base.topology.nodes];
  for (const pack of registry.slice(1)) {
    validateWorldPack(pack);
    const { cards, blessings, relics, enemies: { normal, elite, boss }, events } = pack.pools;
    assert.deepEqual([cards.length, blessings.length, relics.length, normal.length, elite.length, boss.length, events.length],
      [8, 3, 3, 3, 1, 1, 2], pack.name);
    const graph = generateTopology(pack);
    assert.equal(graph.topologyType, 'diamond-dag');
    assert.deepEqual(graph.rows.map(row => row.length), [1, 2, 3, 3, 2, 2, 1]);
    const rarities = cards.map(card => card.rarity);
    assert.deepEqual(['common', 'uncommon', 'rare'].map(rarity => rarities.filter(item => item === rarity).length), [3, 3, 2]);
    for (const card of cards) {
      assert.equal(card.pool, 'world');
      assert.equal(card.floor, pack.floor);
      const plus = resolveCardDefinition(card, true);
      assert.equal(plus.name, `${card.name}+`);
      assert.ok(plus.flags.upgraded);
      assert.notDeepEqual([plus.effects, plus.cost], [card.effects, card.cost], card.id);
    }
    const encounters = [...normal, ...elite, ...boss];
    entries.push(...cards, ...blessings, ...relics, ...encounters,
      ...encounters.flatMap(fight => [...fight.enemies, ...(fight.summons ?? [])]), ...events, ...events.flatMap(event => event.choices));
  }
  assert.equal(entries.filter(entry => entry.upgrade).length, 65);
  assert.ok(entries.every(entry => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id)));
  assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length);
  assert.equal(new Set(registry.map(pack => pack.theme.icon)).size, 4);
  assert.equal(new Set(registry.map(pack => pack.theme.palette.background)).size, 4);
});

test('Marsh and Spire identities include distinct card mechanics, event choices and boss patterns', () => {
  const marsh = floor22Marsh.pools;
  const spire = floor23Spire.pools;
  for (const [pools, flags, effects, statuses] of [
    [marsh, ['exhaust', 'retain', 'innate'], ['draw', 'heal'], ['poison', 'weak', 'dexterity']],
    [spire, ['retain', 'innate', 'exhaust'], ['energy', 'draw'], ['strength', 'dexterity', 'metallicize']],
  ]) {
    const cardEffects = pools.cards.flatMap(card => card.effects);
    for (const flag of flags) assert.ok(pools.cards.some(card => card.flags[flag]), flag);
    for (const type of effects) assert.ok(cardEffects.some(effect => effect.type === type), type);
    for (const status of statuses) assert.ok(cardEffects.some(effect => effect.status === status), status);
    assert.deepEqual(new Set(pools.blessings.map(blessing => blessing.scope)), new Set(['run', 'floor']));
  }
  assert.ok(spire.cards.some(card => card.effects.some(effect => effect.hits > 1)));
  assert.deepEqual(marsh.events.map(event => event.name), ['The Mirror Pool', "Tinkerer's Toll"]);
  assert.deepEqual(spire.events.map(event => event.name), ['Astral Orrery', 'Memory Ledger']);
  assert.equal(marsh.enemies.elite[0].name, 'Alchemist Construct');
  assert.equal(spire.enemies.elite[0].name, 'Void Sentinel');
  const [shards] = marsh.enemies.boss;
  assert.equal(shards.name, 'Sovereign of Shards');
  assert.equal(shards.summons[0].name, 'Shard Minion');
  assert.ok(shards.enemies[0].intents.some(({ effects }) =>
    effects.some(effect => effect.type === 'summon' && effect.enemyId === shards.summons[0].id)));
  const [arbiter] = spire.enemies.boss;
  assert.equal(arbiter.name, 'The Celestial Arbiter');
  const capstone = arbiter.enemies[0].intents.flatMap(intent => intent.effects);
  assert.ok(capstone.some(effect => effect.status === 'ritual'));
  assert.ok(capstone.some(effect => effect.type === 'block'));
  assert.ok(capstone.some(effect => effect.type === 'attack' && effect.hits > 1));
});

test('the Kiln keeps its original combat identity and boss cycle', () => {
  assert.equal(validateWorldPack(floor20Base).name, 'Ashen Crossroads');
  assert.equal(validateWorldPack(floor21Kiln).name, 'Cinder Kiln');
  const { cards, blessings, relics, enemies, events } = floor21Kiln.pools;
  assert.deepEqual([cards.length, blessings.length, relics.length, enemies.normal.length, events.length], [8, 3, 3, 3, 2]);
  assert.deepEqual(enemies.elite.map(encounter => encounter.name), ['Furnace Warden']);
  const boss = enemies.boss[0].enemies[0];
  assert.equal(boss.name, 'The Piston Colossus');
  assert.deepEqual(boss.intents.map(intent => intent.name), ['Guard', 'Charge', 'Heavy Slam']);
  assert.ok(cards.every(card => card.upgrade));
  for (const flag of ['exhaust', 'retain']) assert.ok(cards.some(card => card.flags[flag]));
  for (const status of ['strength', 'weak', 'dexterity']) {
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
  assert.deepEqual(full, unsorted);
  assert.throws(() => registerWorldPack(full, pack), /duplicate/);
  assert.throws(() => registerWorldPack(full, { ...quickPack(22), id: 'floor21-kiln' }), /duplicate/);
  const collision = quickPack(22);
  collision.pools.cards[0].id = 'strike';
  assert.throws(() => registerWorldPack(full, collision), /registry card IDs/);
  for (const id of ['twin-cut', 'venom-blade', 'neutralize']) {
    collision.pools.cards[0].id = id;
    assert.throws(() => registerWorldPack(full, collision), /registry card IDs/);
  }
  collision.pools.cards[0].id = 'steam-vent';
  assert.throws(() => registerWorldPack(full, collision), /registry card IDs/);
  collision.pools.cards[0].id = 'other-vent';
  collision.pools.extraCards.push({ id: 'twin-cut', name: 'Collision', type: 'status', rarity: 'special',
    cost: null, targetMode: 'none', effects: [] });
  assert.throws(() => registerWorldPack(full, collision), /registry card IDs/);
  collision.pools.extraCards.at(-1).id = 'test-daze';
  assert.deepEqual(createWorldRegistry(JSON.parse(JSON.stringify(full))), full);
  assert.ok(Object.isFrozen(registerWorldPack(full, collision)[2].pools.extraCards.at(-1)));
});

test('definition validators reject malformed cards, status keys, intents, hooks and events', () => {
  const pools = floor21Kiln.pools;
  assert.throws(() => validateCardDef({ ...pools.cards[0], cost: -1 }), /cost/);
  assert.throws(() => validateCardDef({ ...pools.cards[0], flags: { mystery: true } }), /unknown field/);
  assert.throws(() => validateCardDef({ ...SHARED_STARTER_CARDS[0], targetMode: 'none' }), /target mode/);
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
  corrupt(p => p.pools.cards.pop(), /exactly 8/);
  corrupt(p => p.pools.cards.push({ ...p.pools.cards[0], id: 'spare' }), /exactly 8/);
  corrupt(p => p.pools.cards[0].floor = 22, /invalid origin/);
  corrupt(p => p.pools.cards[0].pool = 'invalid', /pool/);
  corrupt(p => p.pools.cards.find(card => card.rarity === 'rare').rarity = 'uncommon', /at least 2 rare/);
  corrupt(p => p.pools.cards.filter(card => card.rarity === 'uncommon').forEach(card => { card.rarity = 'common'; }),
    /at least 1 uncommon/);
  corrupt(p => p.pools.cards[0].upgrade.effects.push({ type: 'add-card', pile: 'hand', cardId: 'missing' }), /cardId/);
  corrupt(p => delete p.pools.cards[0].upgrade, /upgradeable/);
  corrupt(p => p.topology.slots.combat.push('unknown-fight'), /slots.combat/);
  corrupt(p => p.theme.palette.background = 'red', /RRGGBB/);
  corrupt(p => p.pools.events[0].choices[0].effects.push({ type: 'card', cardId: 'absent' }), /cardId/);
  corrupt(p => p.pools.enemies.normal[0].enemies[0].intents.push({
    type: 'summon', name: 'Call', effects: [{ type: 'summon', enemyId: 'absent' }],
  }), /unknown summon/);
  assert.throws(() => validateWorldPack({ ...floor20Base, topology: { type: 'full-mesh', nodes: [] } }), /nodes/);
});

test('world packs validate shared affliction references and keep signature cards Altar-only', () => {
  const add = (cardId, pile = 'discardPile') => ({ type: 'add-card', cardId, pile });
  const grant = cardId => ({ type: 'card', cardId });
  const valid = structuredClone(floor21Kiln);
  const effectList = pack => pack.pools.enemies.elite[0].enemies[0].intents[1].effects;
  effectList(valid).push(add('slag-gunk'));
  assert.equal(validateWorldPack(valid), valid);
  for (const [mutate, reason] of [
    [pack => effectList(pack).push(add('iron-shackle')), /combat effect cardId/],
    [pack => effectList(pack).push(add('kiln-brand')), /combat effect cardId/],
    [pack => pack.pools.blessings[0].effects = [grant('cinder-burn')], /blessing effect cardId/],
    [pack => pack.pools.events[0].choices[0].effects.push(grant('kiln-brand')), /event effect cardId/],
    [pack => pack.pools.events[0].choices[0].effects.push(grant('dazed')), /event effect cardId/],
    [pack => pack.pools.cards[0].rarity = 'special', /rarity/],
    [pack => { pack.pools.cards[0].type = 'status'; delete pack.pools.cards[0].upgrade; }, /draft pools/],
    [pack => pack.pools.extraCards[0].endTurnInHand = [{ type: 'lose-hp', amount: 2 }], /requires a status or curse/],
  ]) {
    const copy = structuredClone(floor21Kiln);
    mutate(copy);
    assert.throws(() => validateWorldPack(copy), reason);
  }
  const collision = structuredClone(floor21Kiln);
  collision.pools.extraCards.push({ id: 'dazed', name: 'Duplicate', type: 'status', rarity: 'special',
    cost: null, effects: [], targetMode: 'none' });
  assert.throws(() => createWorldRegistry([collision]), /registry card IDs/);
});

test('engine and packs use neither browser imports nor browser globals', async () => {
  const root = new URL('../../src/', import.meta.url);
  const entries = (await readdir(root, { recursive: true }))
    .filter(path => /^(engine|worlds)\/.*\.(?:m?js|cjs)$/.test(path));
  assert.ok(entries.length >= 13);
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
