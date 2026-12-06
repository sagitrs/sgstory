import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalPackIds, composePacks, CUSTOM_DEAL_RULES, customRngForFloor, dealFloorFromPacks, isCanonicalPackIds,
  isValidCustomSelection, resolveFloorCard, storyRngForFloor, validateCustomPackIds } from '../../src/engine/floor-pack-deal.js';
import { createRng } from '../../src/engine/rng.js';
import { eraCombatSetup, startEraCombat } from '../../src/engine/world-era-combat.js';
import { dealEraDoors, eraDraft, eraNodesAt, eraRng, eraScheduledEncounter, eraVictoryOffer, generateEraMap,
  generateEraShop } from '../../src/engine/world-era-map.js';
import { createEra, currentEraNode, eraReward, eraStock } from '../../src/engine/world-era.js';
import { deserializeEra, serializeEra } from '../../src/engine/world-era-serialize.js';
import { BOX, CLASP, FREQUENCY_JAM, HEAVY_MEMORY, ORDINARY_ERA_RELICS, RING, RING_RARES } from '../../src/worlds/era-items.js';
import { CIPHER_STRIP, DISTRICT_ADDRESSES, ERA_EVENTS, ERA_PACKS, ERA_ROWS, ERA_RULES, eraPeacefulSite, NORMAL_ROWS } from '../../src/worlds/era-rules.js';
import { CUSTOM_SELECTABLE_PACK_IDS, FLOOR_CARD_PACKS, FLOOR_PACK_VERSION, floorCardPack, storyPackId,
  validateFloorCardPacks } from '../../src/worlds/floor-card-packs.js';
import { end, eraAction, eraFightAction, step, verb } from '../fixtures/world-era-policy.js';

const seeds = Array.from({ length: 200 }, (_, seed) => seed);
const worlds = ['kiln', 'marsh'];
const heroes = ['warrior', 'rogue'];
const aids = [-2, -1, 0, 1, 2];
const storyMapHash = 'ee19ebfe95024555b5678e232cce03c79c5f5dd886f00e739b5097d1ae2266ea';

function hashStoryMaps() {
  const hash = createHash('sha256');
  for (const seed of seeds) for (const world of worlds) for (let star = 0; star <= 6; star++) {
    hash.update(JSON.stringify(generateEraMap(seed, world, star)) + '\n');
  }
  return hash.digest('hex');
}

function follow(state, done, policy = eraAction) {
  for (let i = 0; i < 1200; i++) {
    if (done(state)) return state;
    assert.notEqual(state.scene.kind, 'previewBoundary', 'passed the oracle checkpoint');
    state = step(state, policy(state));
  }
  assert.fail(`checkpoint not reached: ${state.heroId}/${state.scene.kind}`);
}

const at = (state, world, r, kind = 'node') => state.scene.kind === kind && currentEraNode(state)?.world === world && state.scene.r === r;
const stage = witness => state => eraAction(state, { witness });

// The fixture was captured with the pinned map module before the refactor.
function captureStoryOracle() {
  const mapSha256 = hashStoryMaps();
  assert.equal(mapSha256, storyMapHash);
  const scheduled = {};
  for (const world of worlds) for (const star of world === 'kiln' ? [1, 2, 3, 4, 5] : [3]) {
    const nodes = generateEraMap(0, world, star).nodes.filter(node => ['normal', 'elite', 'endpoint'].includes(node.type));
    for (const node of new Map(nodes.map(node => [node.contentId, node])).values()) {
      const defs = aids.map(aid => JSON.stringify(eraScheduledEncounter(node, aid)));
      if (node.type !== 'endpoint') assert.ok(defs.every(def => def === defs[0]), 'aid does not change pre-boss fights');
      scheduled[`${world}:${star}:${node.contentId}`] = node.type === 'endpoint' ? defs : defs[0];
    }
  }
  const economy = {};
  const transitions = {};
  const save = (name, state) => { transitions[name] = serializeEra(state); };
  for (const heroId of heroes) {
    const fresh = createEra({ heroId });
    for (const world of worlds) {
      const shop = follow(fresh, state => at(state, world, 4));
      const node = currentEraNode(shop);
      const bought = step(shop, verb('buy', 'good'));
      const shopBefore = { generated: generateEraShop(shop, node), stock: eraStock(shop) };
      const shopAfter = { generated: generateEraShop(bought, node), stock: eraStock(bought) };
      const offers = generateEraMap(shop.seed, world, node.star).nodes
        .filter(node => ['normal', 'elite', 'endpoint'].includes(node.type)).map(node => {
          const encounter = eraScheduledEncounter(node);
          const setup = eraCombatSetup(shop, node, encounter);
          const { startRng, combat } = startEraCombat(shop, node, encounter);
          const { rng, hand, drawPile, discardPile, exhaustPile } = combat;
          return { id: node.id, draft: eraDraft(shop, node), victory: [true, false].map(cache => eraVictoryOffer(shop, node, { cache })),
            opening: { setupRng: setup.rng, startRng, rng, hand, drawPile, discardPile, exhaustPile } };
        });
      economy[`${heroId}:${world}`] = { shopBefore, shopAfter, offers };
      save(`${heroId}:${world}:shop-bought`, bought);
    }
    const ongoing = follow(fresh, state => state.scene.kind === 'fight' && state.scene.inputs.length > 0);
    save(`${heroId}:ongoing-fight`, ongoing);
    const pending = follow(ongoing, state => state.scene.kind === 'reward');
    save(`${heroId}:pending-draft`, pending);
  }

  const fresh = createEra();
  const custody = stage('custody');
  const box = follow(fresh, state => state.items.includes(BOX), custody);
  assert.ok(box.deck.some(card => card.cardId === FREQUENCY_JAM.id));
  save('box-and-jam', box);
  const stunned = follow(box, state => state.scene.sidecar?.stunTarget, custody);
  save('jam-stun-live', stunned);
  save('jam-after-end', step(stunned, end));
  const ring = follow(fresh, state => state.items.includes(RING), custody);
  assert.equal(ring.deck.find(card => card.cardId === HEAVY_MEMORY.id).combatsRemaining, 2);
  save('ring-and-heavy-memory', ring);
  const counted = follow(ring, state => state.deck.some(card => card.cardId === HEAVY_MEMORY.id && card.combatsRemaining === 1), custody);
  save('heavy-memory-counted', counted);
  const district = follow(counted, state => state.scene.kind === 'district', custody);
  save('zero-star-district', district);
  const decoded = follow(district, state => state.items.includes(CIPHER_STRIP), custody);
  assert.ok(!decoded.items.includes(BOX) && !decoded.deck.some(card => card.cardId === FREQUENCY_JAM.id));
  save('lab-decoded', decoded);
  const memorial = follow(decoded, state => RING_RARES.every(id => state.items.includes(id)), custody);
  save('ring-returned', memorial);
  save('f22-preview', follow(memorial, state => state.scene.kind === 'previewBoundary', custody));

  const clasp = follow(fresh, state => state.scene.kind === 'fight' && state.items.includes(CLASP), stage('blueprint'));
  save('clasp-before-attack', clasp);
  save('clasp-after-attack', follow(clasp, state => state.scene.sidecar?.firstAttackUsed, eraFightAction));

  const first = follow(fresh, state => at(state, 'kiln', 11), state => eraAction(state, { policy: 'deliver' }));
  const paid = step(first, verb('deliver', 'crown-anvil'));
  assert.equal(paid.stars.kiln, 4);
  save('upward-delivery', paid);
  const reversed = follow(paid, state => state.scene.kind === 'reward' && state.stars.kiln === 3);
  save('downward-duel-draft', reversed);
  const archive = step(reversed, verb('draft', null, eraReward(reversed)[0]));
  const freight = step(archive, verb('freight', 'sealed-forge-core'));
  assert.equal(freight.visits.at(-1).kind, 'transit');
  save('transit-freight', freight);
  const delivered = step(freight, verb('deliver', 'crown-anvil'));
  save('transit-delivery', delivered);
  const duel = step(delivered, verb('attack', 'colossus'));
  save('transit-duel-live', duel);
  const won = follow(duel, state => state.scene.kind !== 'fight', eraFightAction);
  assert.equal(won.stars.kiln, 3);
  assert.equal(won.gold, delivered.gold);
  save('transit-duel-won', won);
  return { baseline: 'eda9d742d1491b343d8d50e4ae0e0924b1e0a2c1', mapSha256, scheduled, economy, transitions };
}

test('w5.0 map hash, scheduled definitions, offers, openings and transition bytes match the pre-change oracle', () => {
  const oracle = JSON.parse(readFileSync(new URL('../fixtures/floor-packs/w50-oracle.json', import.meta.url), 'utf8'));
  const actual = captureStoryOracle();
  assert.deepEqual(Object.keys(actual), Object.keys(oracle));
  for (const field of Object.keys(oracle)) {
    assert.equal(JSON.stringify(actual[field]), JSON.stringify(oracle[field]), field);
  }
  for (const bytes of Object.values(oracle.transitions)) assert.equal(serializeEra(deserializeEra(bytes)), bytes);
  for (const { shopBefore, shopAfter, offers } of Object.values(actual.economy)) {
    assert.deepEqual(shopAfter.stock.map(({ sold, ...item }) => item), shopBefore.generated);
    assert.deepEqual(shopAfter.stock.filter(item => item.sold).map(item => item.slot), ['good']);
    for (const { draft } of offers) assert.equal(new Set(draft).size, 3);
  }
  // Unlike a delivery good, an owned relic changes fresh stock generation.
  const boughtGood = deserializeEra(oracle.transitions['warrior:marsh:shop-bought']);
  const before = eraStock(boughtGood);
  const boughtRelic = step(boughtGood, verb('buy', 'relic-a'));
  const node = currentEraNode(boughtRelic);
  assert.notDeepEqual(generateEraShop(boughtRelic, node), generateEraShop(boughtGood, node));
  assert.deepEqual(eraStock(boughtRelic), before.map(item => item.slot === 'relic-a' ? { ...item, sold: true } : item));
});

const cardLists = ['combatCards', 'eliteCards', 'eventCards', 'bossCards'];
const counts = floor => cardLists.map(key => floor[key].length);
const all = CUSTOM_SELECTABLE_PACK_IDS;
const doorsOf = deal => deal.internal.nodes.filter(node => node.type === 'event');
const storyDeal = (seed, world, star) => dealFloorFromPacks(
  composePacks([storyPackId(world, star)], ERA_RULES), storyRngForFloor(seed, world, star), ERA_RULES);
const customDeal = (seed, ids) => dealFloorFromPacks(composePacks(ids), customRngForFloor(seed, ids), CUSTOM_DEAL_RULES);

test('catalog is closed, deeply frozen, ordered, and refers only to the authored ordinary pools and shipped art', () => {
  const kilnIds = Array.from({ length: 7 }, (_, star) => `f21-${star}`);
  const marshIds = Array.from({ length: 7 }, (_, star) => `f22-${star}`);
  assert.equal(FLOOR_PACK_VERSION, 'floor-pack/1');
  assert.deepEqual(FLOOR_CARD_PACKS.map(pack => pack.id), [...kilnIds, ...marshIds]);
  assert.deepEqual(all, [...kilnIds.slice(0, 6), ...marshIds.slice(1, 6)]);
  assert.ok(Object.isFrozen(FLOOR_CARD_PACKS) && Object.isFrozen(all));
  assert.equal(floorCardPack('f23-3'), undefined);
  const arts = new Set();
  function collectArt(value) {
    if (!value || typeof value !== 'object') return;
    if (Object.hasOwn(value, 'art')) arts.add(value.art);
    Object.values(value).forEach(collectArt);
  }
  for (const pack of FLOOR_CARD_PACKS) {
    const climb = pack.star >= 1 && pack.star <= 5;
    const district = pack.id === 'f21-0';
    assert.equal(pack.customSelectable, climb || district);
    assert.equal(pack.layout, climb ? 'climb11' : district ? 'district4' : 'settled-stop');
    assert.deepEqual(counts(pack), climb ? [3, 1, 4, 1] : [0, 0, district ? 4 : 1, 0]);
    assert.strictEqual(floorCardPack(storyPackId(pack.world, pack.star)), pack);
    const { rewardPool } = pack;
    const relics = ORDINARY_ERA_RELICS.filter(relic => relic.world === pack.world);
    assert.deepEqual(rewardPool.worldCardIds, ERA_PACKS[pack.world].cards.map(card => card.id));
    assert.equal(rewardPool.worldCardIds.length, 8);
    assert.equal(rewardPool.ordinaryRelicIds.length, pack.world === 'kiln' ? 19 : 6);
    assert.deepEqual(rewardPool.ordinaryRelicIds, relics.map(relic => relic.id));
    assert.equal(rewardPool.palette, pack.world);
    assert.ok(Object.isFrozen(rewardPool.worldCardIds) && Object.isFrozen(rewardPool.ordinaryRelicIds));
    assert.equal(pack.version, FLOOR_PACK_VERSION);
    assert.deepEqual(Object.keys(pack.title), ['en', 'zh-CN']);
    if (!climb) assert.equal(rewardPool.delivery, null);
    arts.add(rewardPool.backdrop);
    collectArt(ERA_PACKS[pack.world].cards);
    collectArt(relics);
    for (const list of cardLists) for (const card of pack[list]) {
      assert.ok(Object.isFrozen(pack[list]) && Object.isFrozen(card));
      collectArt(resolveFloorCard(card));
    }
    assert.ok(pack.eventCards.every(card => card.site === (climb ? 'contested' : district ? 'peaceful' : 'stop-service')));
  }
  assert.ok(arts.size > 30);
  for (const path of arts) {
    assert.match(path, /^\.\/assets\/art\/.*\.webp$/);
    const data = readFileSync(new URL(`../../${path}`, import.meta.url));
    assert.equal(data.toString('ascii', 0, 4), 'RIFF', path);
    assert.equal(data.toString('ascii', 8, 12), 'WEBP', path);
  }
  const district = storyDeal(0, 'kiln', 0);
  assert.deepEqual(district.internal.rows, []);
  assert.deepEqual(district.internal.addresses.map(node => node.card.eventId), DISTRICT_ADDRESSES);
  assert.deepEqual(district.internal.addresses.map(node => resolveFloorCard(node.card)), ERA_EVENTS.kiln[0]);
  for (const [world, star] of [['kiln', 6], ['marsh', 0], ['marsh', 6]]) {
    const { internal, delivery } = storyDeal(0, world, star);
    assert.deepEqual(internal.rows, []);
    assert.equal(internal.addresses.length, 1);
    assert.deepEqual(resolveFloorCard(internal.addresses[0].card), eraPeacefulSite(world, star));
    assert.equal(delivery, null);
  }
});

test('the catalog import graph is acyclic and never reaches the dealer or Story facade', () => {
  const seen = new Set(), visiting = new Set();
  function visit(file) {
    assert.ok(!visiting.has(file.href), `import cycle: ${file.href}`);
    assert.doesNotMatch(file.pathname, /\/(?:world-era-map|floor-pack-deal)\.js$/);
    if (seen.has(file.href)) return;
    visiting.add(file.href);
    const source = readFileSync(file, 'utf8');
    for (const [, specifier] of source.matchAll(/^\s*(?:import\s+|export\s+[\s*{])(?:[^;'"()]*?\bfrom\s*)?['"]([^'"]+)['"]/gm)) {
      visit(new URL(specifier, file));
    }
    visiting.delete(file.href);
    seen.add(file.href);
  }
  visit(new URL('../../src/worlds/floor-card-packs.js', import.meta.url));
  assert.ok(seen.size > 5);
});

test('catalog validation rejects forged shapes, IDs, factions, art and semantic aliases', () => {
  assert.deepEqual(validateFloorCardPacks(structuredClone(FLOOR_CARD_PACKS)), FLOOR_CARD_PACKS);
  const cases = [
    [packs => packs.reverse(), /invalid id/],
    [packs => { packs[0].extra = true; }, /unknown field/],
    [packs => { packs[0].title.en = () => 'callback'; }, /plain acyclic data/],
    [packs => { packs[0].id = 'f23-0'; }, /invalid id/],
    [packs => { packs[0].rewardPool.backdrop = './assets/art/worlds/missing.webp'; }, /unknown backdrop/],
    [packs => { packs[0].rewardPool.backdrop = 'https://example.test/missing.webp'; }, /invalid art path/],
    [packs => { packs[0].rewardPool.factions[0] = 'unknown'; }, /reward factions/],
    [packs => { packs[0].rewardPool.ordinaryRelicIds[0] = BOX; }, /ordinaryRelicIds/],
    [packs => { packs[0].rewardPool.worldCardIds[0] = 'kiln-brand'; }, /worldCardIds/],
    [packs => { packs[0].eventCards[0].eventId = 'fake-lab'; }, /event or service reference/],
    [packs => { packs[1].eventCards[0].sourceId = packs[0].eventCards[0].sourceId; }, /duplicate sourceId/],
    [packs => { packs[1].eventCards[0].variantKey = packs[0].eventCards[0].variantKey; }, /changes play semantics/],
    [packs => { packs[2].combatCards[0].variantKey = packs[1].combatCards[0].variantKey; }, /changes play semantics/],
    [packs => { packs[1].combatCards[0].baseId = 'unknown-foe'; }, /encounter reference/],
    [packs => { packs[1].combatCards[0].scalingProfile = 'kiln-k0'; }, /scalingProfile/],
  ];
  for (const [mutate, reason] of cases) {
    const packs = structuredClone(FLOOR_CARD_PACKS);
    mutate(packs);
    assert.throws(() => validateFloorCardPacks(packs), reason);
  }
  assert.throws(() => storyPackId('spire', 3), /unknown world/);
  assert.throws(() => resolveFloorCard({ kind: 'event', sourceId: 'f23-3/event/fake' }), /unknown floor card/);
});

test('all 2,048 subsets: 2,046 canonical compositions without duplicate variants or reward IDs', () => {
  const invalid = [];
  let valid = 0;
  for (let mask = 0; mask < 2 ** all.length; mask++) {
    const ids = all.filter((_, i) => mask & (1 << i));
    if (!isValidCustomSelection(ids)) {
      invalid.push(ids);
      assert.throws(() => composePacks(ids));
      continue;
    }
    const composed = composePacks([...ids].reverse());
    assert.strictEqual(composed, composePacks(ids));
    assert.ok(Object.isFrozen(composed) && Object.isFrozen(composed.packIds));
    assert.ok(isCanonicalPackIds(composed.packIds));
    assert.deepEqual(composed.packIds, ids);
    const packs = ids.map(floorCardPack);
    for (const list of cardLists) {
      const cards = packs.flatMap(pack => pack[list]);
      const keys = cards.map(card => card.variantKey);
      assert.deepEqual(composed[list].map(card => card.variantKey), [...new Set(keys)]);
      for (const { variantKey, sourcePackIds, ...card } of composed[list]) {
        assert.ok(Object.isFrozen(sourcePackIds));
        assert.deepEqual(sourcePackIds, ids.filter(id => floorCardPack(id)[list].some(card => card.variantKey === variantKey)));
        assert.deepEqual({ ...card, variantKey }, cards[keys.indexOf(variantKey)]);
      }
    }
    for (const pool of ['worldCardIds', 'ordinaryRelicIds']) {
      assert.deepEqual(composed.rewardPool[pool], [...new Set(packs.flatMap(pack => pack.rewardPool[pool]))]);
    }
    valid++;
  }
  assert.deepEqual(invalid, [[], ['f21-0']]);
  assert.equal(valid, 2046);
  for (const ids of [['f21-1', 'f21-1'], ['__proto__'], ['f23-1'], ['f21-6'], ['f22-0'], ['f22-6'], Array(1), null]) {
    assert.equal(isValidCustomSelection(ids), false);
    assert.throws(() => composePacks(ids));
    assert.throws(() => validateCustomPackIds(ids));
  }
  assert.deepEqual(canonicalPackIds(['f22-1', 'f21-5']), ['f21-5', 'f22-1']);
  assert.equal(isCanonicalPackIds(['f22-1', 'f21-5']), false);
  assert.equal(isCanonicalPackIds(['f21-1', 'f21-1']), false);
  assert.equal(isCanonicalPackIds(['f21-99']), false);
  assert.equal(isCanonicalPackIds([]), false);
  assert.deepEqual(counts(composePacks(['f21-3', 'f21-1'])), [6, 2, 8, 2]);
  assert.deepEqual(counts(composePacks(['f21-1', 'f21-0'])), [3, 1, 8, 1]);
  assert.deepEqual(counts(composePacks(['f21-3', 'f22-3'])), [6, 2, 8, 2]);
  assert.deepEqual(counts(composePacks(all)), [12, 4, 24, 4]);
});

test('Marsh and supply aliases share only matching mechanics; provenance uses an independent domain', () => {
  const ids = all.filter(id => id.startsWith('f22-'));
  const sole = composePacks([ids[0]]);
  const aliases = composePacks(ids);
  const allDraws = [];
  const rng = tag => (...d) => createRng(JSON.stringify([tag, ...d]));
  const first = dealFloorFromPacks(sole, rng('alias-test'), CUSTOM_DEAL_RULES);
  const mixed = dealFloorFromPacks(aliases, (...d) => {
    allDraws.push(d);
    return rng('alias-test')(...d);
  }, CUSTOM_DEAL_RULES);
  assert.deepEqual(counts(aliases), counts(sole));
  assert.deepEqual(aliases.rewardPool, sole.rewardPool);
  const assigned = mixed.internal.nodes.filter(node => node.card);
  assert.deepEqual(allDraws.filter(([tag]) => tag === 'source'), [assigned.at(-1), ...assigned.slice(0, -1)]
    .map(({ r, col, card }) => ['source', r, col, card.variantKey]));
  assert.ok(assigned.some(({ card }) => card.sourcePackId !== ids[0]));
  const mechanics = deal => deal.internal.nodes.map(({ card }) => card && [card.variantKey, resolveFloorCard(card)]);
  assert.deepEqual(mechanics(mixed), mechanics(first));
  assert.deepEqual(mixed.delivery, first.delivery);
  for (const list of cardLists) assert.ok(aliases[list].every(card => card.sourcePackIds.length === 5));
  const supply = composePacks(['f21-4', 'f21-5']);
  assert.deepEqual(counts(supply), [6, 2, 4, 2]);
  assert.ok(supply.eventCards.every(card => card.sourcePackIds.length === 2));
});

function assertHidden(deal, storyHint) {
  const visible = JSON.stringify(deal.playerVisible);
  for (const door of doorsOf(deal)) {
    const projected = deal.playerVisible.rows[door.r - 1][door.col];
    assert.deepEqual(Object.keys(projected), ['id', 'r', 'col', 'type', 'next', ...(projected.hint ? ['hint'] : [])]);
    const hint = storyHint ? { 'two-wanderers': 'travel-pack', 'monument-of-patches': 'copper-ring' }[door.card.eventId] : undefined;
    assert.equal(projected.hint, hint);
    for (const key of ['sourceId', 'eventId', 'variantKey']) assert.ok(!visible.includes(door.card[key]), key);
  }
}

function assertSplit(deal) {
  const doors = doorsOf(deal);
  for (const r of [3, 6]) {
    const ids = doors.filter(door => door.r === r).map(door => door.card.eventId);
    assert.equal(ids.filter(id => ['two-wanderers', 'monument-of-patches'].includes(id)).length, 1);
    assert.equal(ids.filter(id => ['last-manual', 'orphan-hearth'].includes(id)).length, 1);
  }
}

test('200 Story seeds preserve the F21/1 split, public IDs, hint policy and legacy RNG domains', () => {
  for (const seed of seeds) {
    const deal = storyDeal(seed, 'kiln', 1);
    assertSplit(deal);
    assertHidden(deal, true);
    assert.equal(deal.internal.rows[2][0].id, 'kiln:1:3:0');
    assert.deepEqual(eraNodesAt(seed, 'kiln', 1, 3).map(node => node.contentId), dealEraDoors(seed, 'kiln', 1).slice(0, 2));
    assert.strictEqual(storyDeal(seed, 'kiln', 1), deal);
  }
  for (const [world, star, domain] of [['kiln', 1, 'split-doors'], ['kiln', 3, 'events'], ['marsh', 3, 'events']]) {
    const domains = [];
    const composed = composePacks([storyPackId(world, star)], ERA_RULES);
    const seed = '熔炉 floor/22';
    const deal = dealFloorFromPacks(composed, (...d) => { domains.push(d); return eraRng(seed, world, star, ...d); }, ERA_RULES);
    assert.deepEqual(domains, [[domain], ['normal-bag', 0], ['normal-bag', 1]]);
    assert.deepEqual(deal, storyDeal(seed, world, star));
  }
});

const mixes = [['f21-1', 'f21-3'], ['f21-0', 'f21-1'], ['f21-3', 'f22-3'], all];
const testContract = {
  kiln: { itemId: 'sealed-forge-core', price: 30, tributeBase: 50 },
  marsh: { itemId: 'cut-prism', price: 20, tributeBase: 30 },
};

test('200 Custom seeds per mix use unique bags and doors, source scaling, and the predealt boss contract', () => {
  for (const seed of seeds) {
    const sole = customDeal(seed, ['f21-1']);
    assertSplit(sole);
    assertHidden(sole, false);
  }
  for (const ids of mixes) {
    const composed = composePacks(ids);
    const bossWorlds = new Set();
    for (const seed of seeds) {
      const deal = customDeal(seed, ids);
      assert.strictEqual(customDeal(seed, [...ids].reverse()), deal);
      assert.ok(Object.isFrozen(deal) && Object.isFrozen(deal.internal.rows[0][0].card));
      const { rows } = deal.internal;
      assert.deepEqual(rows.map(row => row.map(node => node.type)), ERA_ROWS);
      for (const [i, row] of rows.entries()) for (const node of row) assert.deepEqual(node.next, rows[i + 1]?.map(node => node.id) ?? []);
      const rng = (...d) => createRng(JSON.stringify(['custom-deal/1', seed, ids, ...d]));
      for (const [slots, pool, domain] of [
        [NORMAL_ROWS.map(row => rows[row - 1][0]), composed.combatCards, 'normal-bag'],
        [[rows[1][1], rows[6][1]], composed.eliteCards, 'elite-bag'],
      ]) {
        const expected = Array.from({ length: Math.ceil(slots.length / pool.length) }, (_, i) => rng(domain, i).shuffle(pool)).flat();
        assert.deepEqual(slots.map(node => node.card.variantKey), expected.slice(0, slots.length).map(card => card.variantKey));
      }
      const doors = doorsOf(deal);
      assert.deepEqual(doors.map(({ r, col }) => [r, col]), [[3, 0], [3, 1], [6, 0], [6, 1]]);
      assert.deepEqual(doors.map(node => node.card.variantKey), rng('doors').shuffle(composed.eventCards).slice(0, 4).map(card => card.variantKey));
      assert.equal(new Set(doors.map(node => node.card.eventId)).size, 4);
      assertHidden(deal, false);
      const boss = rows[10][0].card;
      assert.equal(boss.variantKey, rng('boss').pick(composed.bossCards).variantKey);
      assert.deepEqual(deal.delivery, testContract[boss.sourceWorld]);
      assert.strictEqual(deal.delivery, floorCardPack(boss.sourcePackId).rewardPool.delivery);
      bossWorlds.add(boss.sourceWorld);
      for (const { card } of deal.internal.nodes) {
        if (!card || card.kind === 'event') continue;
        const { sourceWorld: world, sourceStar: star, baseId: contentId } = card;
        const type = card.kind === 'boss' ? 'endpoint' : card.kind;
        const def = ERA_PACKS[world].enemies[card.kind].find(def => def.id === contentId);
        const k = world === 'kiln' ? Math.abs(3 - star) : 0;
        const actual = resolveFloorCard(card, { aid: -1 });
        assert.deepEqual(actual.enemies.map(enemy => enemy.maxHp), def.enemies.map(enemy => card.kind === 'boss' ?
          enemy.maxHp + 28 * k + 6 : Math.ceil(enemy.maxHp * (1 + 0.25 * k))));
        assert.deepEqual(actual, eraScheduledEncounter({ world, star, type, contentId }, -1));
      }
    }
    assert.equal(bossWorlds.size, ids.some(id => id.startsWith('f22-')) ? 2 : 1);
  }
});

test('independent deal regeneration, unconsumed shared RNG and exact Custom witness doors', () => {
  const composed = composePacks(mixes[3]);
  const stream = createRng('retained-stream');
  const before = stream.serialize();
  const factory = () => stream;
  const first = dealFloorFromPacks(composed, factory, CUSTOM_DEAL_RULES);
  assert.strictEqual(dealFloorFromPacks(composed, factory, CUSTOM_DEAL_RULES), first);
  assert.deepEqual(dealFloorFromPacks(composed, () => stream, CUSTOM_DEAL_RULES), first);
  assert.deepEqual(stream.serialize(), before);
  assert.throws(() => dealFloorFromPacks(composed, customRngForFloor(10, mixes[0]), CUSTOM_DEAL_RULES), /namespace/);
  assert.throws(() => dealFloorFromPacks(composePacks(['f21-0'], ERA_RULES), factory, CUSTOM_DEAL_RULES), /not playable/);
  assert.throws(() => dealFloorFromPacks(composed, factory, ERA_RULES), /not playable/);
  const witnesses = [
    [mixes[1], 10, ['two-wanderers', 'smoking-canteen', 'central-lab', 'orphan-hearth']],
    [mixes[1], 0, ['monument-of-patches', 'last-manual', 'cold-anvil', 'junk-shop']],
    [mixes[1], 32, ['central-lab', 'last-manual', 'two-wanderers', 'smoking-canteen']],
    [mixes[0], 49, ['researcher', 'orphan-hearth', 'monument-of-patches', 'two-wanderers']],
  ];
  for (const [ids, seed, expected] of witnesses) {
    const deal = customDeal(seed, ids);
    assert.deepEqual(doorsOf(deal).map(node => node.card.eventId), expected);
    const reload = (...d) => createRng(JSON.stringify([CUSTOM_DEAL_RULES, seed, ids, ...d]));
    assert.deepEqual(dealFloorFromPacks(composePacks(ids), reload, CUSTOM_DEAL_RULES), deal);
  }
});
