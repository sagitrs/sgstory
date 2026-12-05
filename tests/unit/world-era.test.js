import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getEnemyIntent } from '../../src/engine/effects.js';
import { deepFreeze, validateCardDef } from '../../src/engine/types.js';
import { carryEra, createEra, currentEraEvent, currentEraNode, dispatchEra, eraDestinations, eraDistrictSlots, eraDoorHints,
  eraPriorHostility, eraQuotes, eraReachable, eraRemovable, eraReward, eraStock, hasEraKilnSenateSeat, resolveEraVerb } from '../../src/engine/world-era.js';
import { endEraTurn, inspectEraPlay, playEraCard, previewEraPlay, startEraCombat } from '../../src/engine/world-era-combat.js';
import { assertEraData, validateEraEventRegistry } from '../../src/engine/world-era-events.js';
import { deserializeEra, serializeEra } from '../../src/engine/world-era-serialize.js';
import { eraDraft, eraScheduledEncounter, eraVictoryOffer, generateEraMap, generateEraShop } from '../../src/engine/world-era-map.js';
import { createClimb } from '../../src/engine/world-climb.js';
import { floorSkill } from '../../src/engine/world-expedition.js';
import { eraFaction, validateEraFactionCoverage } from '../../src/worlds/era-factions.js';
import { BLUEPRINT, BOX, CLASP, countEraCurses, ERA_RELICS, FREQUENCY_JAM, HEAVY_MEMORY, LAB_RARES,
  ORDINARY_ERA_RELICS, ordinaryEraRelic, RING, RING_RARES } from '../../src/worlds/era-items.js';
import { CIPHER_STRIP, DELIVERY_GOODS, DISTRICT_ADDRESSES, ERA_DOORS, ERA_PACKS, ERA_ROWS, ERA_WORLDS,
  MAX_ERA_INPUTS } from '../../src/worlds/era-rules.js';
import { getHeroClass } from '../../src/worlds/heroes.js';
import { end, eraAction, eraFightAction, EVENTS, stamp, step, verb, WITNESS_POLICIES } from '../fixtures/world-era-policy.js';

const seeds = Array.from({ length: 200 }, (_, seed) => seed);
const heroes = ['warrior', 'rogue'];
const preview = (state, verbId, entityId = null, selection) => resolveEraVerb(state, verbId, entityId, selection, EVENTS);
const pick = (state, col = 0) => step(state, verb('select-node', eraReachable(state)[col].id));
const fight = (state, policy = eraFightAction) => {
  for (let i = 0; state.scene.kind === 'fight'; i++) {
    assert.ok(i < 400, 'fight policy did not terminate');
    state = step(state, policy(state));
  }
  return state;
};
function until(state, predicate, options, policy = eraAction) {
  for (let i = 0; i < 1800; i++) {
    if (predicate(state)) return state;
    state = step(state, policy(state, options));
    assert.notEqual(state.scene.kind, 'base', 'unexpected loss in witness');
  }
  assert.fail('witness did not reach the requested checkpoint');
}
const ops = state => state.visits.flatMap(visit => visit.rows.flatMap(row => row.ops));
const used = (state, id) => ops(state).some(([type, choice]) => type === 'event' && choice === id);
const endpoint = (state, world = 'kiln') => state.scene.kind === 'node' && currentEraNode(state)?.world === world && currentEraNode(state)?.r === 11;
const choose = (state, choice, selection) => step(state, verb(choice, currentEraEvent(state, EVENTS).choices.find(c => c.id === choice).target, selection));

// Small structural snapshots for exhaustive mechanics branches; simulations
// and the five replay witnesses never use these helpers or edit a state.
function room(seed, world, star, id) {
  const state = createEra({ seed });
  state.stars[world] = star;
  if (star === 0) return { ...state, scene: { kind: 'district', world, address: id } };
  const { r, col } = generateEraMap(seed, world, star).nodes.find(node => node.contentId === id);
  return { ...state, visits: [{ world, star, kind: 'route', rows: [{ r, col, ops: [], firstTerminal: null }], address: null }],
    scene: { kind: 'node', visit: 0, r } };
}
const withCard = (state, cardId, extra) => ({ ...state, nextCardId: state.nextCardId + 1,
  deck: [...state.deck, { id: `card-${state.nextCardId}`, cardId, upgraded: false, ...extra }] });
const remaining = (state, cardId) => state.deck.find(instance => instance.cardId === cardId)?.combatsRemaining;
const labOffer = seed => {
  const state = withCard({ ...room(seed, 'kiln', 0, 'central-lab'), items: [BOX] }, FREQUENCY_JAM.id);
  return preview(state, 'decode', 'old-researcher').params.event.forecast[0].outputs.filter(id => id !== CIPHER_STRIP);
};

// The sampler does not run combat. Each bound follows from summing the largest
// per-row/per-door choice, so it also covers seeds outside the sampled 200.
test('pure 200-seed sampler: door coverage, funding, offers and finite resource bounds', () => {
  const start = performance.now();
  const permutations = new Set(), labPairs = new Set(), ordinaryRare = new Set(), classRareSlots = new Set();
  const pickerSlots = new Set();
  let maxMint = 0, minShop = Infinity, minSettlement = Infinity, split = 0;
  for (const seed of seeds) {
    let minted = 99 + 60 + 180 + 410;
    for (const world of ERA_WORLDS) for (let star = 1; star <= 5; star++) {
      const graph = generateEraMap(seed, world, star);
      assert.deepEqual(graph.rows.map(row => row.map(node => node.type)), ERA_ROWS);
      const doors = graph.nodes.filter(node => node.type === 'event').map(node => node.contentId);
      const expected = world === 'kiln' ? ERA_DOORS.kiln[star] : ERA_DOORS.marsh;
      assert.equal(new Set(doors).size, 4);
      assert.deepEqual(new Set(doors), new Set(expected));
      if (world === 'kiln' && star === 1) {
        const row = id => graph.nodes.find(node => node.contentId === id).r;
        assert.notEqual(row('two-wanderers'), row('monument-of-patches'));
        assert.notEqual(row('last-manual'), row('orphan-hearth'));
        permutations.add(doors.join('/'));
        split++;
      }
      let normal = 0, preShop = 0;
      const state = { seed, heroId: 'warrior', items: [], gold: 0 };
      for (const row of graph.rows) {
        let best = 0;
        for (const node of row) {
          assert.deepEqual(node.next, (graph.rows[node.r] ?? []).map(n => n.id));
          if (!['normal', 'elite', 'endpoint'].includes(node.type)) continue;
          const { gold, relic } = eraVictoryOffer(state, node);
          if (relic) assert.ok(ordinaryEraRelic(relic.id));
          if (node.type === 'normal') { normal += gold; if (node.r < 4) preShop += gold; }
          if (node.type === 'endpoint') {
            ordinaryRare.add(relic.id);
            for (const heroId of heroes) {
              const draft = eraDraft({ ...state, heroId }, node);
              assert.equal(new Set(draft).size, 3);
              const heroPool = getHeroClass(heroId).classCards.filter(card => card.rarity === 'rare');
              const localPool = ERA_PACKS[world].cards.filter(card => card.rarity === 'rare');
              assert.ok(heroPool.some(card => card.id === draft[0]));
              assert.ok(localPool.some(card => card.id === draft[1]));
              draft.forEach((id, index) => classRareSlots.add(`${id}:${index}`));
            }
          }
          best = Math.max(best, gold);
        }
        minted += best;
      }
      const good = DELIVERY_GOODS[world];
      const [freight, , , a, b] = generateEraShop(state, graph.rows[3][0]);
      assert.equal(freight.price, good.price);
      assert.ok(a.id !== b.id || a.id === null);
      assert.ok(preShop >= 36 && preShop >= good.price);
      assert.ok(normal >= 90 && normal - good.price >= (world === 'kiln' ? 60 : 40));
      minShop = Math.min(preShop, minShop);
      minSettlement = Math.min(normal, minSettlement);
    }
    maxMint = Math.max(maxMint, minted);
    const addresses = generateEraMap(seed, 'kiln', 0);
    assert.deepEqual(addresses.addresses, DISTRICT_ADDRESSES);
    assert.deepEqual(addresses.rows, []);
    labPairs.add(labOffer(seed).sort().join('/'));
    for (const heroId of heroes) for (const [star, event, id, target] of [
      [1, 'orphan-hearth', 'learn-rare', 'mira'], [0, 'cold-anvil', 'anvil-rare', 'senior-apprentice'],
    ]) {
      const fixture = { ...room(seed, 'kiln', star, event), heroId };
      const offers = preview(fixture, id, target).offers;
      const index = seed % offers.length;
      const offer = offers[index];
      offers.forEach((card, i) => pickerSlots.add(`${id}/${card.id}/${i}`));
      assert.equal(offer.flags.upgraded, star === 0);
      assert.ok(preview(fixture, id, target, { pick: offer.id }).allowed);
    }
  }
  assert.equal(split, 200);
  assert.equal(permutations.size, 16);
  assert.equal(labPairs.size, 3);
  const bossRares = ORDINARY_ERA_RELICS.filter(relic => relic.rarity === 'rare' && ['dwarven', 'shard-court'].includes(relic.faction));
  assert.deepEqual(ordinaryRare, new Set(bossRares.map(relic => relic.id)));
  for (const heroId of heroes) for (const { id } of getHeroClass(heroId).classCards.filter(card => card.rarity === 'rare')) {
    assert.ok(classRareSlots.has(`${id}:0`) && classRareSlots.has(`${id}:2`), id);
    for (const choice of ['learn-rare', 'anvil-rare']) for (const index of [0, 1, 2]) assert.ok(pickerSlots.has(`${choice}/${id}/${index}`));
  }
  for (const world of ERA_WORLDS) for (const { id } of ERA_PACKS[world].cards.filter(card => card.rarity === 'rare')) {
    assert.ok(classRareSlots.has(`${id}:1`) && classRareSlots.has(`${id}:2`), id);
  }
  const mintBound = 99 + 60 + 10 * (3 * 24 + 2 * 50 + 64) + 180 + 410;
  // Two doors per era, one commitment each; at 0 only the shop removes.
  const maxima = (star, type) => EVENTS.kiln[star].map(event => Math.max(0, ...event.choices.map(choice =>
    choice.effects.filter(effect => effect.type === type).reduce((n, effect) => n + (effect.max ?? effect.amount), 0)))).sort((a, b) => b - a);
  assert.equal([3, 2, 1, 0].flatMap(star => maxima(star, 'max-hp').slice(0, 2)).reduce((a, b) => a + b), 24);
  assert.equal([3, 2, 1, 0].flatMap(star => maxima(star, 'remove').slice(0, 2)).reduce((a, b) => a + b), 7);
  assert.ok(maxMint <= mintBound && mintBound === 3109);
  // No transit payout, and any closed-route up/down round trip burns at least
  // the lowest possible Marsh tribute. Total down steps are bounded by up + 6.
  const minTribute = Math.min(...ERA_WORLDS.map(world => eraQuotes({ ...createEra(), deck: ['a', 'b'].map(id =>
    ({ id, cardId: world === 'kiln' ? 'kiln-pressure-cut' : 'marsh-shard-feint' })) }, world).deliver.gold));
  assert.equal(minTribute, 20);
  assert.equal(Math.floor(mintBound / minTribute), 155);
  const ms = performance.now() - start;
  assert.ok(ms < 3000, `${ms}ms`);
  console.log(`ERA sampler ${ms.toFixed(1)}ms: 16 permutations, ${split}/200 split, 4 addresses, 3 Lab pairs, ` +
    `shop ≥${minShop}G, endpoint ≥${minSettlement}G, sampled mint ≤${maxMint}G (ceiling ${mintBound}G), maxHP +24, removes ≤7, up ≤155/down ≤161`);
});

function simulate(heroId, seed, policy) {
  let state = createEra({ heroId, seed });
  const counts = { terminal: false, cleanTerminal: false, clearedMarsh: false, cleanMarsh: false, deaths: 0,
    retries: 0, losses: {}, jams: 0, removes: 0, maxHP: 0, hp: 0, gold: 0 };
  const retriedNodes = new Set();
  const builtFor = policy === 'deliver' ? 6 : 0;
  for (let n = 0; n < 2200; n++) {
    if (state.scene.kind === 'previewBoundary') break;
    const action = eraAction(state, { policy });
    const jam = action.type === 'PLAY_CARD' && state.scene.combat.hand.some(card => card.id === action.cardInstanceId && card.cardId === FREQUENCY_JAM.id);
    const prev = state;
    state = step(state, action);
    const rowShift = action.verbId === 'deliver' ? 1 : -1;
    for (const world of ERA_WORLDS) if (prev.stars[world] !== state.stars[world]) {
      assert.equal(state.stars[world], prev.stars[world] + rowShift);
      if (world === 'kiln' && state.stars.kiln === builtFor) {
        counts.terminal = true;
        counts.cleanTerminal = counts.deaths === 0;
      }
      if (world === 'marsh') {
        counts.clearedMarsh = counts.terminal;
        counts.cleanMarsh = counts.terminal && counts.deaths === 0;
      }
    }
    if (jam) {
      counts.jams++;
      assert.equal(state.scene.sidecar.stunTarget, action.targetId);
    }
    if (action.selection?.remove) counts.removes += action.selection.remove.length;
    if (prev.scene.kind === 'fight' && state.scene.kind === 'base') {
      const node = currentEraNode(prev);
      const name = `${node.world}/${node.star}/${node.r}`;
      counts.deaths++;
      counts.losses[name] = (counts.losses[name] ?? 0) + 1;
      if (retriedNodes.has(node.id)) break;
      retriedNodes.add(node.id);
      counts.retries++;
    }
    if (prev.scene.kind !== 'fight' || state.scene.kind !== 'fight') {
      assert.ok(state.gold >= 0 && state.gold <= 3109);
      assert.ok(state.hp >= 1 && state.hp <= state.maxHP && state.maxHP <= getHeroClass(heroId).maxHp + 24);
      assert.equal(new Set(state.items).size, state.items.length);
      assert.equal(new Set(state.deck.map(card => card.id)).size, state.deck.length);
      assert.ok(state.deck.filter(card => floorSkill(card.cardId)).length <= 2);
      assert.ok(state.deck.every(card => card.id.startsWith('bound-') || Number(card.id.slice(5)) < state.nextCardId));
    }
    assert.ok(n < 2199, `${heroId}/${seed}/${policy} action loop`);
  }
  assert.ok(counts.removes <= 7);
  return { ...counts, hp: state.hp, gold: state.gold, maxHP: state.maxHP };
}

test('real dispatcher: 200 seeds per hero on the build, starter-only and funded Deliver policies', () => {
  for (const hero of heroes) for (const policy of ['build', 'starter', 'deliver']) {
    const rows = seeds.map(seed => simulate(hero, seed, policy));
    const count = key => rows.filter(row => row[key]).length;
    const sum = key => rows.reduce((n, row) => n + row[key], 0);
    const mean = key => (sum(key) / rows.length).toFixed(2);
    const losses = {};
    for (const row of rows) for (const [where, count] of Object.entries(row.losses)) losses[where] = (losses[where] ?? 0) + count;
    const stats = { hero, policy, cleanTerminal: count('cleanTerminal'), cleanMarsh: count('cleanMarsh'),
      terminalAfterRetry: count('terminal') - count('cleanTerminal'), marshAfterRetry: count('clearedMarsh') - count('cleanMarsh'),
      retries: sum('retries'), deaths: sum('deaths'), losses, hp: mean('hp'), maxHP: mean('maxHP'), gold: mean('gold'),
      removes: sum('removes'), jams: sum('jams'), jamCampaigns: count('jams') };
    if (policy !== 'starter') assert.ok(stats.cleanTerminal >= 100, JSON.stringify(stats));
    if (policy === 'build') assert.ok(stats.cleanMarsh >= 50 && stats.jams > 0, JSON.stringify(stats));
    console.log(`ERA cohort ${JSON.stringify(stats)}`);
  }
});

test('five legal command witnesses replay exactly from their initial seed', () => {
  const goals = {
    custody: state => hasEraKilnSenateSeat(state) && RING_RARES.every(id => state.items.includes(id)),
    blueprint: state => state.items.includes(BLUEPRINT) && !state.items.includes(CLASP),
    charity: state => used(state, 'charity'),
    'ordinary-lab': state => used(state, 'ordinary-lab') && !hasEraKilnSenateSeat(state),
    'immediate-marsh': state => state.scene.kind === 'fight' && currentEraNode(state).world === 'marsh' &&
      state.stars.kiln === 2 && state.visits.length === 2,
  };
  for (const witness of WITNESS_POLICIES) {
    // The fixed recipes are searched from seed 0, then replayed without policy
    // lookups. The event receipt suffixes identify the legal paths.
    let found = false;
    for (const seed of seeds) {
      const start = createEra({ seed, campaignId: `witness-${witness}` });
      let state = start;
      const commands = [];
      for (let n = 0; n < 1200 && state.scene.kind !== 'previewBoundary'; n++) {
        const action = eraAction(state, { witness });
        commands.push(stamp(state, action));
        state = dispatchEra(state, commands.at(-1), EVENTS);
        if (state.scene.kind === 'base' || (witness === 'ordinary-lab' && state.scene.kind === 'fight' && currentEraNode(state).world === 'marsh')) break;
        if (!goals[witness](state)) continue;
        assert.deepEqual(commands.reduce((s, command) => dispatchEra(s, command), start), state);
        assert.deepEqual(deserializeEra(serializeEra(state)), state);
        const eventIds = ops(state).filter(([op]) => op === 'event').map(([, id]) => id);
        console.log(`ERA witness ${witness}: warrior/${seed}, ${commands.length} commands, ${eventIds.join(' → ') || '(no event choices)'}`);
        if (witness === 'charity') assert.ok(!state.items.some(id => ordinaryEraRelic(id)?.faction === 'furnace-kin'));
        if (witness === 'blueprint') assert.ok(eventIds.includes('take-clasp'));
        found = true;
        break;
      }
      if (found) break;
    }
    assert.ok(found, `no legal ${witness} witness`);
  }
});

test('registry rejects long or multi-paragraph intros, generic outcomes, executable data and district combat', () => {
  assert.ok(Object.isFrozen(EVENTS.kiln[0][0].intro));
  assert.equal(currentEraEvent(room(0, 'kiln', 0, 'central-lab')), EVENTS.kiln[0][0]);
  for (const mutate of [
    data => { data.kiln[0][0].intro.en = 'A sentence.\nA second sentence.'; },
    data => { data.kiln[0][0].intro['zh-CN'] = `${'汤'.repeat(64)}。吃吗？`; },
    data => { data.kiln[0][0].outcomes.decode.text.en = 'Reward gained.'; },
    data => { data.kiln[0][0].cast[0].combatProfile = data.kiln[3][0].cast[0].combatProfile; },
    data => { data.kiln[0][0].fixtures[0].lore = () => null; },
    data => { data.marsh[0].cast[0].id = data.marsh[0].cast[0].combatProfile.id = 'unknown-cast'; },
  ]) {
    const data = structuredClone(EVENTS);
    mutate(data);
    assert.throws(() => validateEraEventRegistry(data), TypeError);
  }
  assert.throws(() => assertEraData({ get hidden() { throw new Error('never run'); } }), /unexpected data field/);
});

test('explicit factions, profiles and summon references fail closed', () => {
  const packs = Object.values(ERA_PACKS).flatMap(pack => Object.values(pack.enemies).flat());
  const events = [...Object.values(EVENTS.kiln).flat(), ...EVENTS.marsh];
  validateEraFactionCoverage([...packs, ...events.map(event => ({ enemies: event.cast.flatMap(c => c.combatProfile ? [c.combatProfile] : []) }))]);
  for (const { cast } of events) for (const { id } of cast) assert.ok(eraFaction(id), id);
  assert.equal(eraFaction('clinker-red'), 'kiln-fauna');
  assert.equal(eraFaction('clinker-ochre'), 'kiln-fauna');
  assert.equal(eraFaction('alchemist-construct'), 'marsh-construct');
  assert.equal(eraFaction('constructor'), null);
  const [boss] = ERA_PACKS.marsh.enemies.boss;
  assert.throws(() => validateEraFactionCoverage([{ ...boss, summons: [] }]), /unknown summon shard-minion/);
  assert.throws(() => validateEraFactionCoverage([{ enemies: [{ ...boss.enemies[0], id: 'new-type' }] }]), /unknown profile/);
  assert.throws(() => validateEraFactionCoverage([{ ...boss, summons: [...boss.summons, { ...boss.summons[0], id: 'new-minion' }] }]), /unknown profile/);
});

test('Jam pays and exhausts the exact card, masking only one current intent while housekeeping and sibling act', () => {
  const warden = ERA_PACKS.kiln.enemies.elite[0].enemies[0];
  const canonical = { ...warden, statuses: { poison: 2, weak: 2 } };
  const node = generateEraMap(0, 'kiln', 1).rows[1][1];
  const jamOwner = withCard({ ...createEra(), items: [BOX] }, FREQUENCY_JAM.id);
  const battle = startEraCombat(jamOwner, node, { id: 'two-wardens', enemies: [canonical, canonical], summons: [canonical] }, { visit: 0 });
  const card = [...battle.combat.hand, ...battle.combat.drawPile].find(card => card.cardId === FREQUENCY_JAM.id);
  if (!battle.combat.hand.includes(card)) battle.combat.hand.unshift(...battle.combat.drawPile.splice(battle.combat.drawPile.indexOf(card), 1));
  battle.combat.enemies.forEach(enemy => { enemy.intentIndex = 1; enemy.block = 7; });
  const before = structuredClone(battle);
  deepFreeze(battle);
  const forecast = previewEraPlay(battle, card.id, 'enemy-1');
  assert.equal(forecast.targets[0].hpLoss, 0);
  assert.equal(forecast.stun.originalIntent.name, 'Bank Coals');
  assert.equal(forecast.player.energyAfter, battle.combat.player.energy - 1);
  const played = playEraCard(battle, card.id, 'enemy-1');
  assert.equal(played.combat.player.energy, forecast.player.energyAfter);
  assert.equal(played.combat.exhaustPile.at(-1).id, card.id);
  assert.equal(played.sidecar.stunTarget, 'enemy-1');
  assert.deepEqual(battle, before);
  const attempts = { ...played, combat: { ...played.combat, hand: [card] } };
  assert.deepEqual(inspectEraPlay(attempts, card.id, 'enemy-1').legalTargets, ['enemy-2']);
  assert.throws(() => playEraCard(attempts, card.id, 'enemy-1'), /Illegal Frequency Jam target/);
  const records = [];
  const result = endEraTurn(played, op => records.push(op));
  assert.equal(result.sidecar.stunTarget, null);
  assert.equal(records.filter(op => op.operation === 'inject' && op.cardId === 'cinder-burn').length, 1);
  const [left, right] = result.combat.enemies;
  for (const enemy of [left, right]) {
    assert.equal(enemy.hp, warden.maxHp - 2);
    assert.equal(enemy.statuses.poison, 1);
    assert.equal(enemy.statuses.weak, 1);
    assert.equal(enemy.intentIndex, 2);
    assert.deepEqual(enemy.definition, canonical);
  }
  assert.deepEqual([left.block, left.statuses.strength ?? 0, right.block, right.statuses.strength], [0, 0, 8, 2]);
  assert.deepEqual(result.combat.summons, played.combat.summons);
  const strike = played.combat.hand.find(instance => instance.cardId === 'strike');
  const killable = structuredClone(played);
  killable.combat.enemies[0].hp = 1;
  killable.combat.enemies[0].block = 0;
  assert.equal(playEraCard(killable, strike.id, left.id).sidecar.stunTarget, null);
  assert.equal(getEnemyIntent(result.combat.enemies[0]).name, 'Rake Twice');
});

test('Jam rejects each non-Furnace-kin at inspect, preview and dispatcher; no masked data enters the prefix', () => {
  const enemies = [...ERA_PACKS.kiln.enemies.normal[1].enemies, ...ERA_PACKS.marsh.enemies.elite[0].enemies];
  const node = generateEraMap(0, 'kiln', 3).rows[0][0];
  const owner = withCard({ ...createEra(), items: [BOX] }, FREQUENCY_JAM.id);
  const scene = startEraCombat(owner, node, { id: 'mixed-fauna', enemies: [...enemies, ERA_PACKS.kiln.enemies.elite[0].enemies[0]] }, { visit: 0 });
  const jam = [...scene.combat.hand, ...scene.combat.drawPile].find(card => card.cardId === FREQUENCY_JAM.id);
  if (!scene.combat.hand.includes(jam)) scene.combat.hand.unshift(...scene.combat.drawPile.splice(scene.combat.drawPile.indexOf(jam), 1));
  const state = { ...owner, scene };
  for (const target of scene.combat.enemies.slice(0, 3)) {
    assert.match(inspectEraPlay(scene, jam.id, target.id).reason, /Illegal Frequency Jam target/);
    assert.equal(previewEraPlay(scene, jam.id, target.id).playable, false);
    assert.throws(() => step(state, { type: 'PLAY_CARD', cardInstanceId: jam.id, targetId: target.id }), /Illegal Frequency Jam target/);
  }
  const play = step(state, { type: 'PLAY_CARD', cardInstanceId: jam.id, targetId: 'enemy-4' });
  assert.deepEqual(play.scene.inputs, [['play', jam.id, 'enemy-4']]);
  assert.equal(play.scene.sidecar.stunTarget, 'enemy-4');
  assert.throws(() => step({ ...play, scene: { ...play.scene, combat: { ...play.scene.combat, hand: [jam] } } },
    { type: 'PLAY_CARD', cardInstanceId: jam.id, targetId: 'enemy-4' }), /Illegal Frequency Jam target|No unstunned/);
  const after = step(play, end);
  assert.deepEqual(after.scene.inputs, [['play', jam.id, 'enemy-4'], ['end']]);
  assert.ok(!JSON.stringify(after.scene.combat).includes('Stunned'));
});

test('Steam Clasp grants literal 4/8 before Thorns, only on a legal first Attack, including assists', () => {
  for (const hp of [41, 40, 9]) {
    const enemy = { id: 'ironback', name: 'Ironback', maxHp: 100, statuses: { thorns: 7 }, intents: [{ type: 'wait', name: 'Wait', effects: [] }] };
    const node = generateEraMap(0, 'kiln', 2).rows[2][0];
    const state = { ...createEra(), hp, items: [CLASP] };
    const assistDef = preview(room(0, 'kiln', 2, 'ironback-toll'), 'attack', 'ironback').params.attack.assistDef;
    let fight = startEraCombat(state, node, { id: 'practice', enemies: [enemy] }, { visit: 0, assistDef });
    assert.equal(fight.combat.hand[0].id, assistDef.id);
    fight.combat.player.statuses = { dexterity: 3, frail: 2 };
    const { hand } = fight.combat;
    const strike = hand.find(card => card.cardId === 'strike');
    const defend = hand.find(card => card.cardId === 'defend');
    const baseBlock = hp <= 40 ? 8 : 4;
    const before = structuredClone(fight);
    assert.equal(previewEraPlay(fight, assistDef.id, 'enemy-3', state.items).claspBlock, 0);
    assert.throws(() => playEraCard(fight, assistDef.id, 'enemy-3', state.items), /Illegal target/);
    assert.deepEqual(fight, before);
    const trace = previewEraPlay(fight, assistDef.id, 'enemy-1', state.items);
    assert.equal(trace.player.blockBefore, 0);
    assert.equal(trace.claspBlock, baseBlock);
    assert.equal(trace.blockGain, baseBlock);
    assert.equal(trace.recoil.blocked, Math.min(7, baseBlock));
    fight = playEraCard(fight, assistDef.id, 'enemy-1', state.items);
    assert.deepEqual([fight.combat.player.hp, fight.combat.player.block, fight.combat.player.energy, fight.combat.enemies[0].hp],
      [trace.player.hpAfter, trace.player.blockAfter, trace.player.energyAfter, trace.targets[0].hpAfter]);
    assert.equal(fight.sidecar.firstAttackUsed, true);
    assert.equal(previewEraPlay(fight, strike.id, 'enemy-1', state.items).claspBlock, 0);
    const skill = playEraCard(before, defend.id, null, state.items);
    assert.equal(skill.sidecar.firstAttackUsed, false);
    assert.equal(previewEraPlay(skill, strike.id, 'enemy-1', state.items).claspBlock, baseBlock);
  }
});

test('all event bargains, cast targets and discovery run through forecast and dispatch', () => {
  const candidates = ORDINARY_ERA_RELICS.map(relic => relic.id);
  const parties = [0, 1, 2, 3, 4].map(star => ['kiln', star, EVENTS.kiln[star]]).concat([['marsh', 3, EVENTS.marsh]]);
  for (const [world, star, events] of parties) for (const event of events) {
    const state = { ...room(7, world, star, event.id), gold: 1000 };
    for (const { id: target, lore, combatProfile } of [...event.cast, ...event.fixtures]) {
      const character = event.cast.some(person => person.id === target);
      const view = preview(state, character ? 'talk' : 'observe', target);
      assert.equal(view.command, null);
      assert.deepEqual(view.lore, lore);
      assert.throws(() => step(state, verb(character ? 'talk' : 'observe', target)), /read-only/);
      const attack = preview(state, 'attack', target);
      if (!combatProfile) { assert.equal(attack.allowed, false); continue; }
      const plan = attack.params.attack;
      const expectedHP = event.cast.filter(c => c.id === target || c.group === event.cast.find(c => c.id === target).group)
        .reduce((hp, c) => hp + c.combatProfile.maxHp, 0);
      assert.equal(plan.totalHP, expectedHP);
      const started = step(state, verb('attack', target));
      const result = fight(started);
      assert.deepEqual(result.stars, state.stars);
      assert.equal(result.gold, state.gold);
      assert.equal(result.scene.kind, 'map');
      if (plan.assistDef) {
        assert.equal(started.scene.combat.hand[0].id, plan.assistDef.id);
        assert.equal(plan.assistDef.cost, 0);
        assert.deepEqual(plan.assistDef.flags, { innate: true, retain: true, exhaust: true });
        assert.ok(!result.deck.some(card => card.cardId === plan.assistDef.id));
        assert.ok(result.deck.some(card => card.id === `bound-${world}-${star}-${state.scene.r}-${state.visits[0].rows[0].col}`));
      }
    }
    for (const choice of event.choices) {
      const { id, target, cost, effects } = choice;
      let fixture = structuredClone(state);
      fixture.deck[0].upgraded = true;
      fixture.hp = 45;
      const give = effects.find(effect => ['exchange', 'salvage', 'give'].includes(effect.type));
      const removal = effects.find(effect => effect.type === 'remove');
      const upgrade = effects.find(effect => effect.type === 'upgrade' && !effect.random);
      const quest = effects.find(effect => effect.type === 'linked')?.itemId;
      const selection = {};
      if (give) {
        selection.give = candidates.find(id => {
          const item = ordinaryEraRelic(id);
          return item.world === world && (!give.faction || item.faction === give.faction) && give.tiers.includes(item.rarity);
        });
        fixture.items = [selection.give];
      }
      if (removal) selection.remove = ['card-1'];
      if (upgrade) selection.upgrade = ['card-2', 'card-3'].slice(0, upgrade.count ?? 1);
      if (quest === BLUEPRINT) fixture.items = [CLASP];
      if (quest === 'decode') fixture = withCard({ ...fixture, items: [BOX] }, FREQUENCY_JAM.id);
      if (quest === 'memorial') fixture = withCard({ ...fixture, items: [RING] }, HEAVY_MEMORY.id, { combatsRemaining: 2, lastCountedNode: null });
      let pick = Object.keys(selection).length ? selection : null;
      const needsOffer = effects.find(effect => effect.type === 'card-offer' && effect.choose);
      if (needsOffer) {
        const offers = preview(fixture, id, target, pick).offers;
        assert.equal(new Set(offers.map(card => card.id)).size, 3);
        pick = { ...selection, pick: offers[2].id };
      }
      const before = structuredClone(fixture);
      const offer = preview(fixture, id, target, pick);
      assert.ok(offer.allowed, `${event.id}/${id}: ${offer.reasonKey}`);
      assert.throws(() => dispatchEra(fixture, offer.command, EVENTS), /confirmation/);
      const result = step(fixture, verb(id, target, pick));
      assert.ok(used(result, id));
      assert.equal(result.revision, fixture.revision + 1);
      assert.deepEqual(result.stars, fixture.stars);
      assert.deepEqual(fixture, before);
      assert.equal(result.gold - fixture.gold, offer.params.event.forecast.reduce((n, op) => n + (op.type === 'gold' ? op.amount : op.gold ?? 0), 0));
      assert.throws(() => dispatchEra(result, { ...offer.command, confirmed: true }, EVENTS), /stale revision/);
      for (const effect of cost.filter(op => op.type === 'lose-hp')) {
        const fatal = { ...fixture, hp: effect.amount * (effect.perRemoval ? selection.remove.length : 1) };
        assert.equal(preview(fatal, id, target, pick).reasonKey, 'notEnoughHp');
      }
    }
  }
});

test('rival assists and prizes are specific to the opponent; allied order and solo HP stay unscaled', () => {
  for (const [star, event, target, ally, side, effects, prize] of [
    [2, 'ironback-toll', 'rebel-scout', 'ironback', 'order', [['block', 12], ['draw', 1]], null],
    [2, 'ironback-toll', 'ironback', 'rebel-scout', 'chaos', [['attack', 12], ['vulnerable', 2]], 'kiln-tap'],
    [3, 'watering-down-the-pot', 'pipe-regulator', 'mira', 'order', [['block', 8], ['draw', 1]], 'forge-tonic'],
    [3, 'watering-down-the-pot', 'mira', 'pipe-regulator', 'chaos', [['attack', 9], ['weak', 2]], 'steam-vent'],
  ]) {
    const state = room(1, 'kiln', star, event);
    const plan = preview(state, 'attack', target).params.attack;
    assert.deepEqual(plan.encounter.enemies.map(({ id, maxHp }) => [id, maxHp]), [[target, 44]]);
    assert.equal(plan.ally.id, ally);
    assert.equal(plan.ally.aidSide, side);
    assert.deepEqual(plan.assistDef.effects.map(e => [e.status ?? e.type, e.amount]), effects);
    const won = fight(step(state, verb('attack', target)));
    assert.equal(eraQuotes(won, 'kiln').aid, side === 'order' ? 1 : -1);
    if (prize) assert.equal(won.deck.at(-1).cardId, prize);
    else assert.equal(ordinaryEraRelic(won.items.at(-1)).rarity, 'common');
    assert.equal(eraQuotes(step(won, verb('extract')), 'kiln').aid, 0);
  }
  const pair = room(13, 'kiln', 1, 'two-wanderers');
  const map = { ...pair, scene: { kind: 'map', visit: pair.scene.visit } };
  assert.ok(eraReachable(map).every(node => node.contentId === null));
  assert.deepEqual(eraDoorHints(map), [{ id: eraReachable(map)[0].id, hint: 'travel-pack' }]);
  for (const id of ['daughter', 'family-guard']) {
    assert.deepEqual(preview(pair, 'attack', id).params.attack.encounter.enemies.map(e => e.maxHp), [26, 36]);
  }
  assert.equal(preview(room(1, 'kiln', 2, 'chief-tech'), 'attack', 'bardin').params.attack.totalHP, 24);
  assert.equal(preview(room(1, 'kiln', 1, 'monument-of-patches'), 'attack', 'ironback').params.attack.totalHP, 44);
});

test('deck removals check the whole final deck, preserve IDs, and never offer protected cards', () => {
  const repair = room(5, 'kiln', 3, 'patchwork-repairman');
  const refit = selection => preview(repair, 'refit', 'bardin', selection);
  assert.equal(refit({ remove: ['card-1'], upgrade: ['card-1'] }).reasonKey, 'sameRemoveAndUpgrade');
  assert.equal(refit({ remove: ['card-1', 'card-1'], upgrade: ['card-3'] }).reasonKey, 'invalidSelection');
  assert.equal(refit({ remove: ['card-1'], upgrade: ['card-2'], amount: -60 }).reasonKey, 'invalidSelection');
  const changes = { remove: ['card-1'], upgrade: ['card-2'] };
  const refitted = choose(repair, 'refit', changes);
  changes.remove[0] = 'card-9';
  assert.deepEqual(ops(refitted), [['event', 'refit', { remove: ['card-1'], upgrade: ['card-2'] }]]);
  assert.equal(refitted.nextCardId, repair.nextCardId);
  const side = room(5, 'kiln', 1, 'monument-of-patches');
  const remove = (...ids) => ({ remove: ids });
  const strip = (s, ...ids) => preview(s, 'strip-cards', 'ironback', remove(...ids));
  const five = { ...side, deck: side.deck.slice(0, 5) };
  assert.equal(strip(five, 'card-1').reasonKey, 'unsafeRemainingDeck');
  let protectedDeck = withCard(withCard(withCard({ ...five, items: [BOX] }, FREQUENCY_JAM.id), 'hungover',
    { combatsRemaining: 2, lastCountedNode: null }), HEAVY_MEMORY.id, { combatsRemaining: 2, lastCountedNode: null });
  protectedDeck.deck.push({ id: 'bound-kiln-1-6-0', cardId: 'kiln-brace-drill' }, { id: 'temp-3', cardId: 'cinder-burn' },
    { id: 'assist-rival', cardId: 'assist-rival' });
  assert.deepEqual(eraRemovable(protectedDeck).map(card => card.id), five.deck.map(card => card.id));
  for (const { id } of protectedDeck.deck.slice(5)) assert.equal(strip(protectedDeck, id).reasonKey, 'invalidRemoval');
  const onlyDamage = { ...side, deck: side.deck.map(({ id }, index) => ({ id, cardId: index === 0 ? 'strike' : 'defend', upgraded: false })) };
  assert.equal(strip(onlyDamage, 'card-1').reasonKey, 'unsafeRemainingDeck');
  const poison = withCard({ ...onlyDamage, heroId: 'rogue' }, 'venom-flask');
  const valid = choose({ ...poison, hp: 11 }, 'strip-cards', remove('card-1', 'card-2'));
  assert.equal(valid.hp, 1);
  assert.equal(valid.nextCardId, poison.nextCardId);
  assert.equal(strip({ ...poison, hp: 10 }, 'card-1', 'card-2').reasonKey, 'notEnoughHp');
  const cleansable = withCard({ ...room(1, 'kiln', 0, 'junk-shop'), deck: refitted.deck }, 'iron-shackle');
  assert.ok(eraRemovable(cleansable, 'starter-or-curse').some(card => card.cardId === 'iron-shackle'));
});

test('Mira alone raises max HP before printed healing; rest uses the new ceiling and both soup outcomes are quoted', () => {
  for (const heroId of heroes) {
    const initial = getHeroClass(heroId).maxHp;
    const first = { ...room(36, 'kiln', 3, 'watering-down-the-pot'), heroId, maxHP: initial, hp: initial - 5, gold: 500 };
    const ration = choose(first, 'ration');
    assert.equal(ration.maxHP, initial + 6);
    assert.equal(ration.hp, initial + 6);
    const soup = preview(first, 'soup', 'mira').params.event.forecast[1];
    assert.deepEqual(soup.outcomes, [{ heal: 5, probability: 0.5 }, { heal: 5, probability: 0.5, cardId: 'forge-tonic' }]);
    const second = { ...ration, ...room(36, 'kiln', 1, 'orphan-hearth'), heroId, maxHP: ration.maxHP, hp: 10, gold: 500 };
    const hearth = choose(second, 'fund-hearth');
    assert.equal(hearth.maxHP, initial + 16);
    assert.equal(hearth.hp, 35);
    const third = { ...room(36, 'kiln', 0, 'smoking-canteen'), heroId, hp: hearth.hp, maxHP: hearth.maxHP, gold: 500 };
    const preparation = choose(third, 'prep-meal');
    assert.equal(preparation.maxHP, initial + 24);
    assert.equal(preparation.hp, hearth.hp);
    assert.equal(preparation.deck.filter(card => card.upgraded).length, 2);
    const ineligible = { ...third, deck: third.deck.map((card, i) => ({ ...card, upgraded: i !== 0 })) };
    assert.equal(preview(ineligible, 'prep-meal', 'mira').reasonKey, 'invalidUpgrade');
    const rest = { ...preparation, stars: { kiln: 1, marsh: 3 }, visits: [{ world: 'kiln', star: 1, kind: 'route', address: null,
      rows: [{ r: 8, col: 0, ops: [], firstTerminal: null }] }], scene: { kind: 'node', visit: 0, r: 8 } };
    assert.equal(step(rest, verb('rest')).hp, 35 + Math.ceil(0.3 * preparation.maxHP));
    assert.equal(step(rest, verb('rest', null, rest.deck.find(card => !card.upgraded).id)).hp, 35);
  }
});

test('separate district slots warn on foregone custody; handback does not remove Heavy Memory', () => {
  let state = room(0, 'kiln', 0, 'central-lab');
  state = withCard({ ...state, items: [BOX, RING, 'slag-apron'], gold: 500, hp: 7 }, FREQUENCY_JAM.id);
  const jam = state.deck.at(-1).id;
  state = withCard(state, HEAVY_MEMORY.id, { combatsRemaining: 2, lastCountedNode: null });
  assert.deepEqual(preview(state, 'ordinary-lab', 'old-researcher', { give: 'slag-apron' }).params.warning, { closesAddressWith: BOX });
  assert.equal(preview(state, 'ordinary-lab', 'old-researcher', { give: BOX }).allowed, false);
  assert.equal(preview(state, 'decode', 'old-researcher').params.warning, null);
  const decoded = choose(state, 'decode');
  assert.equal(decoded.hp, 7);
  assert.equal(decoded.nextCardId, state.nextCardId);
  assert.ok(!decoded.deck.some(card => card.id === jam));
  assert.equal(LAB_RARES.filter(id => decoded.items.includes(id)).length, 2);
  assert.ok(hasEraKilnSenateSeat(decoded));
  assert.equal(preview(decoded, 'decode', 'old-researcher').reasonKey, 'spentAddress');
  let moved = step(step(step(decoded, verb('address')), verb('extract')), verb('enter'));
  assert.deepEqual(moved.visits, decoded.visits);
  assert.equal(moved.scene.address, null);
  moved = step(moved, verb('address', 'junk-shop'));
  assert.deepEqual(preview(moved, 'shop-uncommon', 'young-shopkeeper').params.warning, { closesAddressWith: RING });
  assert.equal(preview(moved, 'attack', 'ironback-statue').reasonKey, 'peacefulStop');
  const memorial = choose(moved, 'return-ring');
  assert.equal(remaining(memorial, HEAVY_MEMORY.id), 2);
  assert.equal(memorial.hp, memorial.maxHP);
  assert.ok(!memorial.items.includes(RING));
  assert.deepEqual(eraDistrictSlots(memorial).map(slot => slot.used), [true, false, true, false]);
  const mended = choose(step(memorial, verb('address', 'cold-anvil')), 'mend', { upgrade: ['card-1'] });
  const fed = choose(step(mended, verb('address', 'smoking-canteen')), 'meal');
  assert.deepEqual(fed.visits.map(visit => [visit.kind, visit.address]), [
    ['district', 'central-lab'], ['district', 'junk-shop'], ['district', 'cold-anvil'], ['district', 'smoking-canteen'],
  ]);
});

test('countdowns track world, era, row and column independently per copy; Extract does not tick, defeat does', () => {
  const nodeIds = ['kiln:1:2:0', 'marsh:1:2:0', 'kiln:2:2:0', 'kiln:1:5:0', 'kiln:1:2:1'];
  const original = ['hungover', HEAVY_MEMORY.id, 'hungover'].map((cardId, i) => ({ id: `card-${i + 1}`, cardId, combatsRemaining: 2, lastCountedNode: null }));
  const { deck: once } = countEraCurses(original.slice(0, 2), nodeIds[0]);
  assert.deepEqual(countEraCurses(once, nodeIds[0]).deck, once);
  for (const distinct of nodeIds.slice(1)) {
    const { deck, cleared } = countEraCurses([...once, original[2]], distinct);
    assert.deepEqual(cleared, ['card-1', 'card-2']);
    assert.deepEqual(deck, [{ ...original[2], combatsRemaining: 1, lastCountedNode: distinct }]);
  }
  const curseProps = { combatsRemaining: 2, lastCountedNode: null };
  const initial = withCard(withCard(createEra(), 'hungover', curseProps), HEAVY_MEMORY.id, curseProps);
  const begin = state => pick(step(state, verb('enter')));
  const started = begin(initial);
  const abandoned = step(step(started, end), verb('extract'));
  assert.deepEqual(abandoned.deck, initial.deck);
  assert.equal(abandoned.visits[0].rows[0].firstTerminal, null);
  const lost = fight(begin(abandoned), () => end);
  assert.equal(lost.scene.kind, 'base');
  assert.equal(lost.hp, lost.maxHP);
  for (const id of ['hungover', HEAVY_MEMORY.id]) assert.equal(remaining(lost, id), 1);
  const won = fight(begin(lost));
  assert.equal(won.visits[0].rows[0].firstTerminal, 'defeat');
  for (const id of ['hungover', HEAVY_MEMORY.id]) assert.equal(remaining(won, id), 1);
  const cleared = fight(pick(step(won, verb('draft'))));
  assert.equal(cleared.nextCardId, initial.nextCardId);
  assert.ok(cleared.deck.every(card => !['hungover', HEAVY_MEMORY.id].includes(card.cardId)));
  const drafted = step(cleared, verb('draft', null, eraReward(cleared)[0]));
  assert.equal(drafted.deck.at(-1).id, `card-${initial.nextCardId}`);
});

test('signed reversal at a cleared endpoint is freight-only, and first-pay, cache and draft cannot be farmed', () => {
  const initial = createEra({ seed: 0 });
  assert.deepEqual(Object.keys(initial), ['schema', 'rules', 'mode', 'origin', 'campaignId', 'revision', 'seed', 'heroId', 'hp', 'maxHP',
    'gold', 'deck', 'nextCardId', 'items', 'stars', 'visits', 'scene']);
  const nav = step(initial, verb('enter'));
  assert.deepEqual(nav.visits, []);
  assert.deepEqual(eraDestinations(nav), ['kiln']);
  const shop = until(nav, s => currentEraNode(s)?.type === 'shop', { policy: 'deliver' });
  const stock = eraStock(shop);
  const shopped = step(shop, verb('buy', 'good'));
  const resumed = pick(step(step(shopped, verb('extract')), verb('enter')));
  assert.deepEqual(eraStock(resumed).map(({ sold, ...offer }) => offer), stock.map(({ sold, ...offer }) => offer));
  assert.equal(eraStock(resumed)[0].sold, true);
  const firstEndpoint = until(resumed, endpoint, { policy: 'deliver' });
  const firstPaid = step(firstEndpoint, verb('deliver', 'crown-anvil'));
  assert.equal(firstPaid.stars.kiln, 4);
  assert.equal(firstPaid.gold, firstEndpoint.gold - eraQuotes(firstEndpoint).deliver.gold + 60);
  assert.equal(firstPaid.hp, firstEndpoint.hp);
  assert.deepEqual(eraDestinations(firstPaid), ['kiln', 'marsh']);
  const row1 = fight(pick(firstPaid));
  assert.equal(row1.scene.kind, 'reward');
  assert.deepEqual(row1.items, firstPaid.items, 'no second row-1 cache');
  const secondEndpoint = until(row1, endpoint);
  const duel = fight(step(secondEndpoint, verb('attack', 'colossus')));
  assert.equal(duel.stars.kiln, 3);
  assert.ok(duel.gold >= secondEndpoint.gold + 48 && duel.gold <= secondEndpoint.gold + 64);
  assert.equal(duel.scene.kind, 'reward');
  assert.equal(preview(duel, 'travel', 'marsh').reasonKey, 'pendingDraft');
  assert.equal(preview(step(duel, verb('extract')), 'travel', 'marsh').reasonKey, 'pendingDraft');
  const onward = step(duel, verb('skip-travel', 'marsh'));
  assert.deepEqual(onward.scene, { kind: 'junction', world: 'marsh' });
  assert.deepEqual(ops(onward).at(-1), ['draft', null]);
  let state = step(duel, verb('draft', null, eraReward(duel)[0]));
  assert.equal(currentEraNode(state).r, 11);
  assert.deepEqual(eraReachable(state), []);
  assert.equal(state.visits.length, 2);
  assert.deepEqual(eraStock(state), [{ slot: 'freight', kind: 'good', id: 'sealed-forge-core', price: 30 }]);
  assert.deepEqual(preview(state, 'deliver', 'crown-anvil').params.quote, {
    kind: 'deliver', quantity: 1, itemId: 'sealed-forge-core', gold: 50, freight: 30, total: 80,
  });
  assert.equal(preview({ ...state, gold: 79 }, 'deliver', 'crown-anvil').reasonKey, 'notEnoughGold');
  assert.equal(preview(state, 'buy', 'class-card').allowed, false);
  const before = state;
  const freight = step(state, verb('freight', 'sealed-forge-core'));
  const reentered = step(step(freight, verb('extract')), verb('enter'));
  assert.deepEqual(eraStock(reentered), []);
  state = step(reentered, verb('deliver', 'crown-anvil'));
  const combined = step(before, verb('deliver', 'crown-anvil'));
  assert.deepEqual(state.visits, combined.visits);
  assert.equal(state.stars.kiln, 4);
  assert.deepEqual(state.visits.at(-1), { world: 'kiln', star: 3, kind: 'transit', address: null, rows: [
    { r: 11, col: 0, firstTerminal: null, ops: [['freight', 'sealed-forge-core'], ['deliver']] },
  ] });
  assert.equal(state.gold, before.gold - 80);
  assert.deepEqual(state.items, before.items);
  assert.deepEqual(eraStock(state), eraStock(before));
  const transitWin = fight(step(state, verb('attack', 'colossus')));
  assert.equal(transitWin.stars.kiln, 3);
  assert.equal(transitWin.gold, state.gold);
  assert.deepEqual(transitWin.items, state.items);
  assert.deepEqual(eraReward(transitWin), []);
  assert.deepEqual(transitWin.visits.at(-1).rows[0].ops, [['attack', 'colossus'], ['win']]);
  assert.equal(transitWin.visits.filter(visit => visit.kind === 'route').length, 2);
});

test('F22 arrival heal occurs only once; Extract cannot start another contested visit or switch the committed column', () => {
  const draft = until(createEra(), s => s.scene.kind === 'reward' && s.stars.kiln === 2);
  let state = step(draft, verb('skip-travel', 'marsh'));
  const navOnly = step(step(state, verb('extract')), verb('travel', 'marsh'));
  assert.deepEqual(navOnly.visits, state.visits);
  const first = preview(state, 'select-node', eraReachable(state)[0].id);
  assert.equal(first.params.arrivalHP, state.maxHP);
  state = pick(state);
  assert.equal(state.scene.entryHP, state.maxHP);
  let damaged = state;
  while (damaged.hp >= damaged.maxHP) damaged = step(damaged, end);
  state = step(damaged, verb('extract'));
  assert.ok(state.hp < state.maxHP);
  assert.equal(preview(state, 'travel', 'kiln').reasonKey, 'unfinishedClimb');
  const resumed = step(state, verb('enter'));
  assert.equal(preview(resumed, 'select-node', eraReachable(resumed)[0].id).params.arrivalHP, undefined);
  assert.equal(pick(resumed).scene.entryHP, state.hp);
  state = until(resumed, s => s.scene.kind === 'map' && eraReachable(s)[0]?.r === 2);
  const committed = pick(state, 1);
  const reentry = step(step(committed, verb('extract')), verb('enter'));
  assert.equal(eraReachable(reentry).length, 1);
  assert.equal(eraReachable(reentry)[0].col, 1);
  assert.deepEqual(reentry.visits, committed.visits);
});

test('Kiln k scaling appends mixed intents in order; Marsh scheduled content stays unscaled by era', () => {
  for (const star of [1, 2, 3, 4, 5]) {
    const k = Math.abs(3 - star);
    const kiln = generateEraMap(5, 'kiln', star);
    const boss = eraScheduledEncounter(kiln.rows[10][0], 2).enemies[0];
    assert.equal(boss.maxHp, 78 + 28 * k - 12);
    assert.equal(boss.intents[0].effects[0].type, 'block');
    assert.equal(boss.intents[1].effects[0].status, 'strength');
    assert.equal(boss.intents[2].effects[0].amount, 18 + k);
    if (k) assert.deepEqual(boss.intents.slice(0, 2).map(({ type, effects }) => [type, effects[1].amount]),
      [['mixed', 6 + 2 * k], ['mixed', 5 + 2 * k]]);
    const warden = eraScheduledEncounter(kiln.rows[1][1]).enemies[0];
    assert.equal(warden.maxHp, Math.ceil(54 * (1 + 0.25 * k)));
    assert.deepEqual(warden.intents[2].effects[0], { type: 'attack', hits: 2, amount: 6 + k });
    const marsh = generateEraMap(5, 'marsh', star);
    assert.equal(eraScheduledEncounter(marsh.rows[1][1]), ERA_PACKS.marsh.enemies.elite[0]);
    assert.equal(eraScheduledEncounter(marsh.rows[10][0], 2).enemies[0].maxHp, 95);
  }
});

test('upper Kiln and both Marsh terminals are peaceful; only a paid heal appends a service receipt', () => {
  const legacy = createClimb();
  for (const [world, star, keeper, fixture] of [
    ['kiln', 6, 'keeper', 'gauge'], ['marsh', 0, 'reedkeeper', 'reed-marker'], ['marsh', 6, 'lapidary', 'prism-socket'],
  ]) {
    const old = { ...structuredClone(legacy), hp: 30, chaosByWorld: { kiln: 6, marsh: world === 'marsh' ? star : 3 },
      scene: { kind: 'stop', world } };
    const state = carryEra(old);
    assert.deepEqual(state.scene, { kind: 'junction', world });
    assert.deepEqual(state.visits, []);
    assert.equal(state.hp, old.hp);
    assert.equal(state.gold, old.gold);
    assert.deepEqual(eraReachable(state), []);
    assert.deepEqual(eraDistrictSlots(state), []);
    assert.equal(preview(state, 'attack', keeper).reasonKey, 'peacefulStop');
    assert.equal(preview(state, 'talk', keeper).command, null);
    assert.equal(preview(state, 'observe', fixture).command, null);
    assert.equal(preview(state, 'next-floor').allowed, true);
    const paid = step(state, verb('heal', keeper));
    assert.equal(paid.hp, 42);
    assert.equal(paid.gold, old.gold - 15);
    assert.equal(paid.visits[0].kind, 'service');
    assert.equal(preview(step(step(paid, verb('extract')), verb('travel', world)), 'heal', keeper).reasonKey, 'spentService');
    old.floors[world].stopServiceUsed = true;
    assert.equal(preview(carryEra(old), 'heal', keeper).reasonKey, 'spentService');
  }
  const unsafe = structuredClone(legacy);
  unsafe.floors.kiln.rows.push({ r: 1, col: 0, ops: [], firstTerminal: 'defeat' });
  assert.throws(() => carryEra(unsafe), /safe w4 boundary/);
});

test('prior hostility is a pure earlier-era attack receipt matched against a cast group', () => {
  const attack = step(room(9, 'kiln', 3, 'patchwork-repairman'), verb('attack', 'battered-guard'));
  const later = room(9, 'kiln', 2, 'chief-tech');
  later.visits.unshift(attack.visits[0]);
  later.scene.visit++;
  const before = structuredClone(later);
  const history = [{ star: 3, eventId: 'patchwork-repairman', target: 'battered-guard' }];
  assert.deepEqual(eraPriorHostility(later, 'kiln', 2, 'bardin-workshop', EVENTS), history);
  assert.deepEqual(eraPriorHostility(later, 'kiln', 3, 'bardin-workshop', EVENTS), []);
  assert.deepEqual(eraPriorHostility(later, 'kiln', 2, 'torg-family', EVENTS), []);
  const discovery = resolveEraVerb(later, 'talk', 'bardin');
  assert.deepEqual(discovery.hostility, history);
  assert.match(discovery.hostilityLore.en, /remembers you raising a card/);
  assert.equal(discovery.command, null);
  assert.deepEqual(later, before);
});

test('1,024 accepted inputs retire safely on a nonterminal action, but a terminal last input settles normally', () => {
  const started = pick(step(createEra(), verb('enter')));
  const atLimit = structuredClone(started);
  atLimit.scene.inputs = Array.from({ length: MAX_ERA_INPUTS - 1 }, () => ['end']);
  const messages = [];
  const extracted = step(atLimit, end, EVENTS, op => messages.push(op));
  assert.equal(extracted.scene.kind, 'base');
  assert.equal(extracted.gold, started.gold);
  assert.deepEqual(extracted.visits, started.visits);
  assert.ok(messages.some(op => op.key === 'eraInputLimitRetreat'));
  const strike = atLimit.scene.combat.hand.find(card => card.cardId === 'strike');
  const [enemy, ...others] = atLimit.scene.combat.enemies;
  enemy.hp = 1;
  for (const other of others) other.hp = 0;
  const won = step(atLimit, { type: 'PLAY_CARD', cardInstanceId: strike.id, targetId: enemy.id });
  assert.equal(won.scene.kind, 'reward');
  assert.equal(won.visits[0].rows[0].firstTerminal, 'win');
});

test('reserved rewards are unique, correctly projected, and outside the normal economy', () => {
  assert.equal(ERA_RELICS.length, 34);
  assert.equal(new Set(ERA_RELICS.map(relic => relic.id)).size, 34);
  assert.equal(ORDINARY_ERA_RELICS.length, 25);
  const { eraOp, 'zh-CN': name, ...projection } = FREQUENCY_JAM;
  validateCardDef(projection);
  assert.equal(eraOp, 'jamOneFurnaceKin');
  assert.equal(name, '同频干扰');
  validateCardDef(HEAVY_MEMORY.card);
  for (const id of [BOX, CLASP, RING, BLUEPRINT, ...LAB_RARES, ...RING_RARES]) assert.equal(ordinaryEraRelic(id), undefined);
  const items = [BLUEPRINT, 'phase-lamp', 'archive-hammer', 'last-bearing', 'nameplate', RING, 'tape-capstan'];
  const state = { ...createEra(), items };
  const node = generateEraMap(state.seed, 'kiln', 3).rows[0][0];
  const combat = startEraCombat(state, node, eraScheduledEncounter(node), { visit: 0 }).combat;
  assert.deepEqual([combat.player.block, combat.player.energy, combat.player.statuses.strength,
    combat.player.statuses.dexterity, combat.hand.length], [15, 5, 2, 2, 9]);
  const blocked = { ...room(0, 'kiln', 3, 'researcher'), items: ['second-heart', ...ORDINARY_ERA_RELICS.filter(relic =>
    relic.faction === 'dwarven' && relic.rarity === 'rare').slice(0, 3).map(relic => relic.id)] };
  const before = structuredClone(blocked);
  assert.equal(preview(blocked, 'trade-rare', 'torg', { give: 'second-heart' }).reasonKey, 'notEnoughDistinctRelics');
  assert.throws(() => choose(blocked, 'trade-rare', { give: 'second-heart' }), /notEnoughDistinctRelics/);
  assert.deepEqual(blocked, before);
});
