import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startCombat, endTurn } from '../../src/engine/combat.js';
import { inspectCardPlay } from '../../src/engine/effects.js';
import { validateCardDef, validateRelicDef } from '../../src/engine/types.js';
import { createCampaign as createV3 } from '../../src/engine/world-v3.js';
import { floorSkill } from '../../src/engine/world-expedition.js';
import { climbCombatSetup, makeClimbAssist, startClimbCombat } from '../../src/engine/world-climb-combat.js';
import {
  climbDraft, climbRng, climbVictoryOffer, generateClimbMap, generateClimbShop, researchExchange,
  selectClimbRelic,
} from '../../src/engine/world-climb-map.js';
import {
  carryClimb, climbEventOutcome, climbQuotes, climbReachable, climbReward, climbStock, climbUpgrade, createClimb,
  currentClimbEvent, dispatchClimb, hasKilnSenateSeat, kilnEnding, resolveClimbVerb,
} from '../../src/engine/world-climb.js';
import { CLIMB_RELICS, climbModifiers } from '../../src/worlds/climb-relics.js';
import { CLIMB_PACKS, CLIMB_WORLDS, CLIMB_PRICES, CIPHER_STRIP, TIERS } from '../../src/worlds/climb-rules.js';
import { HUNGOVER, HUNGOVER_CLEARED } from '../../src/worlds/climb-afflictions.js';
import { floor21Kiln } from '../../src/worlds/floor21-kiln.js';
import { floor22Marsh } from '../../src/worlds/floor22-marsh.js';
import { getHeroClass } from '../../src/worlds/heroes.js';
import { EVENTS, climbAction, fightAction } from '../fixtures/world-climb-policy.js';
import { CLIMB_EVENTS, validateClimbEventRegistry } from '../../src/engine/world-climb-events.js';
import { RESEARCH_REACTIONS, SCOPE_CODA } from '../../src/worlds/climb-event-copy.js';

const seeds = Array.from({ length: 200 }, (_, seed) => seed);
const heroes = ['warrior', 'rogue'];
const verb = (verbId, entityId = null, selection) => ({ type: 'VERB', verbId, entityId,
  ...(selection !== undefined && { selection }), confirmed: true });
const command = (state, action) => ({ ...action, campaignId: state.campaignId, revision: state.revision });
const step = (state, action, events = EVENTS, record) => dispatchClimb(state, command(state, action), events, record);
const preview = (state, action, events = EVENTS) => resolveClimbVerb(state, action.verbId, action.entityId, action.selection, events);
const end = { type: 'END_TURN' };
const last = state => state.floors[state.scene.world].rows.at(-1);
const select = (state, col = 0, events = EVENTS) => step(state, verb('select-node', climbReachable(state, events)[col].id), events);
const finish = (state, action = fightAction, events = EVENTS, record) => {
  for (let n = 0; state.scene.kind === 'fight'; n++) {
    assert.ok(n < 350, 'combat loop');
    state = step(state, action(state), events, record);
  }
  return state;
};

function inventory(state) {
  assert.equal(state.schema, 'worlds/4');
  assert.equal(state.mode, 'climb');
  assert.equal(state.rules, 'w4.0');
  assert.ok(Number.isSafeInteger(state.gold) && state.gold >= 0);
  assert.ok(state.hp > 0 && state.hp <= getHeroClass(state.heroId).maxHp);
  assert.equal(new Set(state.items).size, state.items.length);
  assert.equal(new Set(state.deck.map(card => card.id)).size, state.deck.length);
  assert.ok(state.deck.filter(card => floorSkill(card.cardId)).length <= 2);
  assert.ok(state.deck.every(card => card.id.startsWith('bound-') ||
    (card.id.startsWith('card-') && Number(card.id.slice(5)) < state.nextCardId)));
}

test('pure 200-seed map, offers, reachability and gold proof', () => {
  const start = performance.now();
  const doors = { kiln: new Set(), marsh: new Set() };
  const tradeTiers = new Set();
  let maxMinted = 0;
  for (const seed of seeds) {
    let minted = 99 + 60 + 150;
    for (const world of CLIMB_WORLDS) {
      const graph = generateClimbMap(seed, world, CLIMB_EVENTS);
      assert.deepEqual(graph.rows.map(row => row.map(node => node.type)), [
        ['normal'], ['normal', 'elite'], ['event', 'event'], ['shop'], ['normal'], ['event', 'event'],
        ['normal', 'elite'], ['rest'], ['normal'], ['rest'], ['endpoint'],
      ]);
      const normals = graph.nodes.filter(node => node.type === 'normal');
      assert.deepEqual(normals.map(node => node.contentId), [0, 1].flatMap(bag =>
        climbRng(seed, world, 'normal-bag', bag).shuffle(CLIMB_PACKS[world].enemies.normal.map(def => def.id))).slice(0, 5));
      const events = graph.nodes.filter(node => node.type === 'event').map(node => node.contentId);
      assert.equal(new Set(events).size, 4);
      events.forEach(id => doors[world].add(id));
      for (const node of graph.nodes) {
        assert.equal(node.id, `${world}:${node.r}:${node.col}`);
        assert.deepEqual(node.next, (graph.rows[node.r] ?? []).map(next => next.id));
        assert.ok(node.next.length <= 2);
      }
      const state = { seed, heroId: 'warrior', items: [] };
      const prizes = new Map();
      for (const node of graph.nodes.filter(node => ['normal', 'elite', 'endpoint'].includes(node.type))) {
        const offer = climbVictoryOffer(state, node);
        prizes.set(node.id, offer);
        for (const heroId of heroes) {
          const ids = climbDraft({ ...state, heroId }, node);
          const [hero, local] = [getHeroClass(heroId).classCards, CLIMB_PACKS[world].cards];
          assert.equal(new Set(ids).size, 3);
          assert.ok(hero.some(card => card.id === ids[0]));
          assert.ok(local.some(card => card.id === ids[1]));
          assert.ok([...hero, ...local].some(card => card.id === ids[2]));
          if (node.type === 'endpoint') assert.ok(ids.every(id => [...hero, ...local].find(card => card.id === id).rarity === 'rare'));
        }
      }
      assert.ok(normals.slice(0, 2).reduce((sum, node) => sum + prizes.get(node.id).gold, 0) >= 36);
      assert.ok(normals.reduce((sum, node) => sum + prizes.get(node.id).gold, 0) >= 90);
      minted += graph.rows.reduce((sum, row) => sum + Math.max(0, ...row.map(node => prizes.get(node.id)?.gold ?? 0)), 0);
      const shop = generateClimbShop(state, graph.rows[3][0]);
      assert.deepEqual(shop.map(stock => stock.kind), ['good', 'card', 'card', 'relic', 'relic']);
      assert.equal(shop[0].price, world === 'kiln' ? 30 : 20);
      assert.ok(shop[3].id !== shop[4].id || shop[3].id === null);
      for (const stock of shop.slice(1)) assert.equal(stock.price, CLIMB_PRICES[stock.kind][TIERS.indexOf(stock.tier)]);
      const researcher = graph.nodes.find(node => node.contentId === 'researcher');
      if (researcher) {
        const items = [prizes.get('kiln:1:0').relic.id, prizes.get('kiln:2:1').relic.id];
        for (const tier of TIERS) {
          const input = CLIMB_RELICS.find(relic => items.includes(relic.id) && relic.faction === 'furnace-kin' && relic.rarity === tier);
          if (input && researchExchange({ ...state, items }, researcher, `trade-${tier}`, tier, input.id).allowed) tradeTiers.add(tier);
        }
      }
    }
    maxMinted = Math.max(maxMinted, minted);
  }
  for (const world of CLIMB_WORLDS) assert.deepEqual(doors[world], new Set(CLIMB_EVENTS[world].map(event => event.id)));
  assert.deepEqual(tradeTiers, new Set(TIERS));
  assert.ok(maxMinted <= 781 && 99 + 60 + 150 + 2 * (24 * 3 + 50 * 2 + 64) === 781);
  const elapsed = performance.now() - start;
  assert.ok(elapsed < 3000, `sampler ran in ${elapsed.toFixed(0)}ms`);
  console.log(`Sampler: ${elapsed.toFixed(0)}ms, max sampled mint ${maxMinted}G (bound 781G)`);
});

function simulate(heroId, seed, config = {}) {
  let state = createClimb({ heroId, seed });
  const stats = { deaths: 0, intake: 0, spend: 0, cursedDraws: 0, curseClears: 0, hp: 0, defeats: {},
    kilnDuelFirst: false, kilnDuel: false, twoDuelFirst: false, twoDuel: false, deliveries: 0, complete: false, trade: null, eliteWins: {} };
  let curseInHand = new Set();
  let curseTurn = 0;
  let curseRemaining = 0;
  for (let n = 0; state.scene.kind !== 'previewBoundary'; n++) {
    assert.ok(n < 1800, `${heroId}/${seed}: command loop`);
    const action = climbAction(state, { ...config, events: CLIMB_EVENTS });
    const previous = state;
    state = step(previous, action, CLIMB_EVENTS, event => {
      if (event.key === 'hungoverCleared') {
        assert.equal(curseRemaining, 1);
        stats.curseClears++;
      }
    });
    const delta = state.gold - previous.gold;
    // F21 Deliver combines tribute spending and travel pay in one publication.
    if (action.verbId === 'deliver' && previous.scene.world === 'kiln') {
      stats.intake += 60;
      stats.spend += 60 - delta;
    } else {
      stats.intake += Math.max(0, delta);
      stats.spend -= Math.min(0, delta);
    }
    if (action.verbId?.startsWith('trade-')) {
      stats.trade = action.verbId.slice(6);
      assert.equal(state.items.includes(action.selection), false);
      assert.equal(state.items.filter(id => id === CIPHER_STRIP).length, 1);
    }
    const curse = state.deck.find(card => card.cardId === 'hungover');
    curseRemaining = curse?.combatsRemaining ?? 0;
    if (state.scene.kind === 'fight') {
      const { hand, turn } = state.scene.combat;
      if (previous.scene.kind !== 'fight' || turn !== curseTurn) curseInHand = new Set();
      for (const card of hand.filter(card => card.cardId === 'hungover' && !curseInHand.has(card.id))) {
        stats.cursedDraws++;
        curseInHand.add(card.id);
      }
      curseTurn = turn;
    }
    if (state.scene.kind === 'base' && previous.scene.kind === 'fight') {
      const { world, r } = previous.scene;
      const key = `${world}:${r}`;
      const defeats = stats.defeats[key] = (stats.defeats[key] ?? 0) + 1;
      stats.deaths++;
      if (defeats >= 3) break;
    }
    if (previous.scene.kind !== 'fight' || state.scene.kind !== 'fight') inventory(state);
  }
  const { kiln, marsh } = state.floors;
  const first = floor => floor.rows[10]?.firstTerminal === 'win';
  stats.kilnDuelFirst = first(kiln);
  stats.kilnDuel = state.chaosByWorld.kiln === 0;
  stats.twoDuel = CLIMB_WORLDS.every(world => state.chaosByWorld[world] === 0);
  stats.twoDuelFirst = stats.twoDuel && first(kiln) && first(marsh);
  stats.deliveries = CLIMB_WORLDS.filter(world => state.chaosByWorld[world] === 6).length;
  stats.complete = state.scene.kind === 'previewBoundary';
  stats.hp = state.hp;
  assert.equal(state.gold, 99 + stats.intake - stats.spend);
  assert.ok(stats.intake + 99 <= 781);
  for (const world of CLIMB_WORLDS) {
    const { rows } = state.floors[world];
    stats.eliteWins[world] = rows.filter(row => [2, 7].includes(row.r) && row.col === 1 && row.ops.some(([op]) => op === 'win')).length;
    rows.forEach((row, i) => {
      assert.equal(row.r, i + 1);
      for (const op of ['win', 'draft', 'deliver', 'event', 'attack']) assert.ok(row.ops.filter(([kind]) => kind === op).length <= 1);
    });
  }
  return stats;
}

test('actual dispatcher: published policy on 200 seeds per hero plus fixed elite and Deliver cohorts', () => {
  const trades = new Set();
  for (const hero of heroes) {
    const normal = seeds.map(seed => simulate(hero, seed));
    const count = predicate => normal.filter(predicate).length;
    const sum = value => normal.reduce((total, result) => total + result[value], 0);
    const first = count(s => s.kilnDuelFirst);
    const pair = count(s => s.twoDuelFirst);
    const clean = count(s => s.twoDuel && s.deaths === 0);
    const kilnRetries = count(s => s.kilnDuel && !s.kilnDuelFirst);
    const retryPair = count(s => s.twoDuel && !s.twoDuelFirst);
    console.log(`${hero} n=200: F21 first=${first}, both first=${pair}, both deathless=${clean}, F21 wins after retry=${kilnRetries}, ` +
      `both after boss retry=${retryPair}, completed=${count(s => s.complete)}, deaths=${sum('deaths')}, ` +
      `mean HP=${(sum('hp') / 200).toFixed(2)}, intake=${(sum('intake') / 200).toFixed(2)}G, spend=${(sum('spend') / 200).toFixed(2)}G, ` +
      `curse draws=${sum('cursedDraws')}, expiries=${sum('curseClears')}`);
    assert.ok(first >= 100 && pair >= 50 && clean >= 50);
    assert.ok(sum('curseClears') > 0);
    const elite = seeds.map(seed => simulate(hero, seed, { elite: true }));
    const deliver = seeds.slice(0, 12).map(seed => simulate(hero, seed, { deliver: true, tradeTiers: ['common'] }));
    const dualElite = CLIMB_WORLDS.map(world => elite.filter(s => s.twoDuel && s.eliteWins[world] === 2).length);
    const deliveryWins = deliver.filter(s => s.complete && s.deliveries === 2).length;
    assert.ok(dualElite.every(Boolean));
    assert.ok(deliveryWins > 0);
    const witnesses = {};
    for (const [cohort, results] of [['elite', elite], ['deliver', deliver]]) results.forEach((result, seed) => {
      if (result.trade && result.complete) {
        trades.add(result.trade);
        witnesses[result.trade] ??= `${cohort}/${seed}`;
      }
    });
    console.log(`${hero} side routes: two-elite Duel winners kiln=${dualElite[0]}/200 marsh=${dualElite[1]}/200, both Deliver=${deliveryWins}/12, trades=${JSON.stringify(witnesses)}`);
  }
  assert.deepEqual(trades, new Set(TIERS));
});

const normalNode = generateClimbMap(0, 'kiln', EVENTS).rows[0][0];
const twinWait = { id: 'practice-dummies', enemies: ['left', 'right'].map(id => ({ id, name: id, maxHp: 500,
  intents: [{ type: 'wait', name: 'Wait', effects: [] }] })) };

test('all 25 relic hooks execute with exact amounts, timing and targets, in catalog order', () => {
  const specs = {
    'slag-apron': ['open:block:5'], 'signal-eye': ['open:weak:1:all'], 'pilot-fuse': ['open:enemy-hp:4:all'],
    'safety-valve': ['start:block:2'], 'pressure-tooth': ['open:strength:1'], 'warning-coil': ['open:vulnerable:2:all'],
    'second-heart': ['start:energy:1'], 'warning-drum': ['open:strength:2', 'open:block:5'],
    'return-spring': ['open:block:4', 'start:draw:1'], 'chalk-line': ['open:draw:1'],
    'bench-vice': ['open:block:6'], 'spark-file': ['open:thorns:2'], 'lodged-rivet': ['open:dexterity:1'],
    emberspoon: ['end:heal:1'], 'cap-lamp': ['open:energy:1', 'open:block:3'],
    'grandpas-flywheel': ['open:strength:2', 'open:draw:1'], 'double-bottom': ['open:block:10', 'end:block:2'],
    'shift-clock': ['open:energy:1', 'start:draw:1'], 'first-hammer': ['open:ritual:1'],
    'ferry-knot': ['open:block:5'], 'reed-strainer': ['open:poison:2:all'], 'flood-bell': ['start:energy:1'],
    'mirror-bead': ['open:draw:1'], 'opal-spindle': ['end:block:3'], 'second-face': ['open:dexterity:2', 'open:draw:1'],
  };
  const ids = Object.keys(specs);
  assert.deepEqual(CLIMB_RELICS.map(relic => relic.id), ids);
  const projected = climbModifiers([...ids].reverse().concat(ids, CIPHER_STRIP, 'cut-prism', 'sealed-forge-core'));
  assert.deepEqual(projected.map(relic => relic.id), ids);
  for (const relic of projected) {
    validateRelicDef(relic);
    for (const key of Object.keys(relic)) assert.ok(['id', 'name', 'description', 'art', 'hooks'].includes(key));
    const state = { ...createClimb(), hp: 65, items: [relic.id] };
    const trace = [];
    const record = entry => trace.push(entry);
    const { combat } = startClimbCombat(state, normalNode, twinWait, {}, record);
    endTurn(combat, record);
    const timing = { onCombatStart: 'open', onTurnEnd: 'end', onTurnStart: 'start' };
    const actual = trace.map(entry => {
      assert.equal(entry.source.id, relic.id);
      const { source, targetId, status, operation, before, after, count } = entry;
      return `${timing[source.timing]}:${status ?? operation}:${count ?? Math.abs(after - before)}` +
        (targetId?.startsWith('enemy-') ? `:${targetId}` : '');
    });
    const expected = specs[relic.id].flatMap(spec => spec.endsWith(':all') ? [1, 2].map(n => `${spec.slice(0, -3)}enemy-${n}`) : [spec]);
    assert.deepEqual(actual, [...expected, ...expected.filter(spec => spec.startsWith('start:'))], relic.id);
  }
  for (const historic of [...floor21Kiln.pools.relics, ...floor22Marsh.pools.relics]) {
    const current = projected.find(relic => relic.id === historic.id);
    assert.equal(current.art, historic.art);
    assert.deepEqual(current.hooks, historic.hooks);
  }
  assert.equal(projected.filter(relic => relic.art).length, 6);
  const { combat } = startClimbCombat({ ...createClimb(), items: ['lodged-rivet', 'second-face', 'safety-valve', 'ferry-knot'] },
    normalNode, twinWait);
  assert.equal(combat.player.statuses.dexterity, 3);
  assert.equal(combat.player.block, 7, 'relic Block is literal, not scaled by Dexterity');
});

test('ordinary drop fallback stays local and descends; shops keep the rolled tier or open empty', () => {
  const kiln = CLIMB_RELICS.filter(relic => relic.world === 'kiln');
  const owned = (faction, tier) => kiln.filter(relic => relic.faction === faction && relic.rarity === tier).map(relic => relic.id);
  const find = (items, sameTier = false) => selectClimbRelic(items, 'kiln', 'furnace-kin', 'uncommon',
    climbRng(12, 'kiln', 'unit'), { sameTier });
  const ownA = owned('furnace-kin', 'uncommon');
  const ownBoth = [...ownA, ...owned('dwarven', 'uncommon')];
  assert.equal(find([]).faction, 'furnace-kin');
  assert.equal(find(ownA).faction, 'dwarven');
  assert.equal(find(ownBoth).rarity, 'rare');
  assert.equal(find(ownBoth).faction, 'furnace-kin');
  assert.equal(find([...ownBoth, ...owned('furnace-kin', 'rare')]).faction, 'dwarven');
  assert.equal(find([...ownBoth, ...kiln.filter(relic => relic.rarity === 'rare').map(relic => relic.id)]).rarity, 'common');
  assert.equal(find(kiln.map(relic => relic.id)), null);
  assert.equal(find(ownBoth, true), null);
  const node = { world: 'kiln', r: 4, col: 0 };
  const state = createClimb();
  const initial = generateClimbShop(state, node);
  const rolled = initial[3].tier;
  const items = kiln.filter(relic => relic.rarity === rolled).map(relic => relic.id);
  assert.deepEqual(generateClimbShop({ ...state, items }, node)[3], { ...initial[3], id: null, price: null });
});

test('shop relic slots reserve distinct IDs, and never reprice after reserving the last of a tier', () => {
  for (const [world, items, lastUncommon] of [
    ['marsh', ['opal-spindle'], 'reed-strainer'],
    ['kiln', ['safety-valve', 'pressure-tooth', 'warning-coil', 'lodged-rivet', 'emberspoon'], 'cap-lamp'],
  ]) {
    let bothUncommon = 0;
    for (const seed of seeds) {
      const node = { world, r: 4, col: 0 };
      const [, , , first, second] = generateClimbShop({ seed, heroId: 'warrior', items: Object.freeze(items) }, node);
      assert.ok(first.id !== second.id || first.id === null, `${world}/${seed} offered the same relic twice`);
      if (first.tier === 'uncommon' && second.tier === 'uncommon') {
        bothUncommon++;
        assert.equal(first.id, lastUncommon);
        assert.equal(first.price, 125);
        assert.deepEqual(second, { slot: 'relic-b', kind: 'relic', id: null, tier: 'uncommon', price: null });
      }
    }
    assert.ok(bothUncommon > 0, `no matching tier rolls in ${world}`);
  }
});

test('a single-faction event prize refuses without payment even if another faction has that tier', () => {
  const event = goTo(start(0), 'kiln', 3);
  assert.equal(currentClimbEvent(event, EVENTS).id, 'parts-drawer');
  const buy = verb('buy-joint', 'repair-bot');
  const items = ['lodged-rivet', 'emberspoon'];
  const available = step({ ...event, items }, buy);
  assert.deepEqual(available.items, [...items, 'cap-lamp']);
  assert.equal(available.gold, event.gold - 55);

  const exhausted = { ...event, items: available.items };
  const before = structuredClone(exhausted);
  const result = preview(exhausted, buy);
  assert.equal(result.reasonKey, 'noUnownedRelic');
  assert.equal(result.command, null);
  assert.throws(() => step(exhausted, buy), /noUnownedRelic/);
  assert.deepEqual(exhausted, before);
});

test('strict Researcher exchange refuses concrete failures, never rerolls or duplicates the strip', () => {
  const node = { world: 'kiln', r: 3, col: 1 };
  const inputIds = ['return-spring', 'second-heart'];
  const state = { ...createClimb({ seed: 5 }), items: [CIPHER_STRIP, ...inputIds, 'first-hammer'] };
  const before = structuredClone(state);
  const trade = id => researchExchange(state, node, 'trade-rare', 'rare', id);
  const first = trade(inputIds[0]);
  const second = trade(inputIds[1]);
  const ordered = climbRng(5, 'kiln', 3, 1, 'research', 'trade-rare').shuffle(CLIMB_RELICS.filter(relic =>
    relic.faction === 'dwarven' && relic.rarity === 'rare').map(relic => relic.id));
  assert.deepEqual(first.outputs.map(relic => relic.id), ordered.filter(id => !state.items.includes(id)).slice(0, 2));
  assert.deepEqual(second.outputs, first.outputs);
  assert.deepEqual(trade(inputIds[0]), first);
  assert.deepEqual(first.items, [CIPHER_STRIP, inputIds[1], 'first-hammer', ...first.outputs.map(relic => relic.id)]);
  assert.equal(trade('warning-drum').reasonKey, 'researchInputNotOwned');
  assert.equal(trade('first-hammer').reasonKey, 'researchInputWrongFactionOrTier');
  const nearExhausted = { ...state, items: first.items };
  assert.deepEqual(researchExchange(nearExhausted, node, 'trade-rare', 'rare', inputIds[1]),
    { allowed: false, reasonKey: 'notEnoughDistinctResearchOutputs' });
  assert.deepEqual(state, before);
});

test('Marsh projection touches only normal/elite maxima and per-hit attacks, with original boss summons', () => {
  assert.equal(CLIMB_PACKS.kiln, floor21Kiln.pools);
  const base = floor22Marsh.pools.enemies;
  const climb = CLIMB_PACKS.marsh.enemies;
  assert.equal(climb.boss, base.boss);
  for (const kind of ['normal', 'elite']) {
    for (const [i, encounter] of base[kind].entries()) {
      assert.deepEqual(climb[kind][i], { ...encounter, enemies: encounter.enemies.map(enemy => ({ ...enemy,
        maxHp: Math.floor(enemy.maxHp * 0.8), intents: enemy.intents.map(intent => ({ ...intent, effects: intent.effects.map(effect =>
          effect.type === 'attack' ? { ...effect, amount: Math.max(1, Math.floor(effect.amount * 0.75)) } : effect) })),
      })) });
    }
  }
  const [boss] = climb.boss;
  const node = { world: 'marsh', r: 11, col: 0 };
  const { combat } = startClimbCombat(createClimb(), node, boss);
  assert.equal(combat.enemies[0].maxHp, 107);
  const after = endTurn(combat);
  assert.deepEqual(after.enemies[1].definition, base.boss[0].summons[0]);
  assert.ok([...after.hand, ...after.drawPile, ...after.discardPile].some(card => card.cardId === 'dazed'));
});

const start = (seed, heroId) => step(createClimb({ seed, heroId }), verb('enter'));

function nativeDoor(world, eventId) {
  for (const seed of seeds) {
    const node = generateClimbMap(seed, world, CLIMB_EVENTS).rows[2].find(node => node.contentId === eventId);
    if (node) return goTo(start(seed), world, node.r, node.col, CLIMB_EVENTS);
  }
  assert.fail(`No native door for ${world}/${eventId}`);
}

test('all eleven native events are frozen and bilingual, with strict declarative authoring', () => {
  assert.equal(validateClimbEventRegistry(CLIMB_EVENTS), CLIMB_EVENTS);
  assert.deepEqual(CLIMB_EVENTS.kiln.map(event => event.title['zh-CN']), [
    '困惑的研究员', '两只手，一只阀', '末班矿车', '两副围裙', '奶奶的零件抽屉', '矮了一格的勺', '停了一拍的锤',
  ]);
  assert.deepEqual(CLIMB_EVENTS.marsh.map(event => event.title.en), [
    'The Second Passenger', 'Two Timetables', 'Practice in the Glass', 'The Dry Sunken Case',
  ]);
  const [research] = CLIMB_EVENTS.kiln;
  for (const locale of ['en', 'zh-CN']) {
    for (const tier of TIERS) assert.equal(research.outcomes[`trade-${tier}`].text[locale],
      `${RESEARCH_REACTIONS[tier][locale]}\n\n${SCOPE_CODA[locale]}`);
    assert.equal(research.outcomes['share-a-drink'].text[locale], RESEARCH_REACTIONS.drink[locale]);
  }
  for (const [world, pool] of Object.entries(CLIMB_EVENTS)) for (const event of pool) {
    assert.ok(Object.isFrozen(event) && Object.isFrozen(event.outcomes) && Object.isFrozen(event.choices[0].effects));
    const copy = [event.title, ...event.paragraphs, ...event.choices.flatMap(choice => [choice.label, choice.refusal]),
      ...[...event.cast, ...event.fixtures].flatMap(target => [target.name, target.lore]), ...Object.values(event.outcomes).map(o => o.text)];
    assert.ok(copy.every(text => text.en.length && /[\p{Script=Han}]/u.test(text['zh-CN'])));
    const before = nativeDoor(world, event.id);
    assert.equal(currentClimbEvent(before), event, 'default dispatcher uses the native registry');
    for (const [verbId, targets] of [['talk', event.cast], ['observe', event.fixtures]]) for (const target of targets) {
      const lore = resolveClimbVerb(before, verbId, target.id);
      assert.equal(lore.command, null);
      assert.deepEqual(lore.lore, target.lore);
    }
    const passed = dispatchClimb(before, command(before, verb('pass')));
    assert.equal(climbEventOutcome(passed, world, 3).key, 'pass');
    for (const choice of event.choices) {
      const selection = choice.selection === 'upgrade' ? 'card-1' : choice.selection === 'relic' ?
        before.items.find(id => CLIMB_RELICS.some(relic => relic.id === id && relic.rarity === choice.effects[0].inputTier)) ?? 'missing' : undefined;
      const decision = resolveClimbVerb(before, choice.id, choice.target, selection);
      if (!decision.allowed) {
        assert.equal(event.id, 'researcher');
        assert.equal(decision.command, null);
        assert.ok(decision.refusal.en && decision.refusal['zh-CN']);
        continue;
      }
      const after = dispatchClimb(before, { ...decision.command, confirmed: true });
      const costs = type => choice.cost.filter(cost => cost.type === type).reduce((n, cost) => n + cost.amount, 0);
      assert.equal(after.gold - before.gold, costs('gold') + choice.effects.filter(effect => effect.type === 'gold').reduce((n, effect) => n + effect.amount, 0));
      const health = decision.params.event.forecast.filter(effect => effect.type === 'heal' || effect.type === 'heal-roll');
      const baseHP = before.hp - costs('lose-hp');
      if (health.length) {
        const [forecast] = health;
        const possible = forecast.outcomes?.map(outcome => outcome.heal) ?? [forecast.amount];
        assert.ok(possible.includes(after.hp - baseHP));
      } else assert.equal(after.hp, baseHP);
      assert.equal(climbEventOutcome(after, world, 3).key, choice.outcomeKey);
      for (const effect of choice.effects) {
        if (effect.type === 'card' || effect.type === 'curse') assert.equal(after.deck.at(-1).cardId, effect.cardId);
        if (effect.type === 'upgrade') assert.ok(after.deck.find(card => card.id === selection).upgraded);
        if (effect.type === 'aid') assert.equal(climbQuotes(after, world).aid, event.cast.find(c => c.id === choice.target).aidSide === 'order' ? 1 : -1);
        if (effect.type === 'relic') {
          const prize = CLIMB_RELICS.find(relic => relic.id === after.items.at(-1));
          assert.equal(prize.rarity, effect.tier);
          if (effect.sameFaction) assert.equal(prize.faction, effect.faction);
        }
      }
    }
  }
  for (const mutation of [
    event => event.paragraphs.pop(), event => delete event.cast[0].lore.en, event => { event.choices[0].refusal = null; },
    event => { event.choices[0].target = 'foreign'; }, event => { event.choices[0].cost = [{ type: 'gold', amount: 2 }]; },
    event => { event.choices[0].effects = [{ type: 'eval' }]; }, event => { event.choices[0].effects = [() => 1]; },
    event => { event.cast[0].combatProfile.maxHp = 0; }, event => { event.outcomes.victory.effects = [{ type: 'upgrade' }]; },
    event => event.hostileEdges.push(['solo', 'solo']), event => { event.fixtures[0].id = event.cast[0].id; },
  ]) {
    const registry = structuredClone(CLIMB_EVENTS);
    mutation(registry.kiln[0]);
    assert.throws(() => validateClimbEventRegistry(registry), TypeError);
  }
});

test('native rival, allied and solo attacks use printed profiles and no generic rewards', () => {
  for (const [world, pool] of Object.entries(CLIMB_EVENTS)) for (const event of pool) {
    const node = nativeDoor(world, event.id);
    if (!event.cast.length) {
      assert.equal(resolveClimbVerb(node, 'attack', event.fixtures[0].id).allowed, false);
      continue;
    }
    const plans = event.cast.map(person => resolveClimbVerb(node, 'attack', person.id).params.attack);
    if (['two-aprons', 'mirror-practice'].includes(event.id)) {
      assert.deepEqual(plans[0].encounter, plans[1].encounter);
      assert.deepEqual(plans[0].encounter.enemies.map(enemy => enemy.maxHp), [26, 36]);
    }
    for (const [i, person] of event.cast.entries()) {
      const { encounter, assistDef, ally } = plans[i];
      if (event.hostileEdges.length) {
        assert.deepEqual(encounter.enemies.map(enemy => [enemy.id, enemy.maxHp]), [[person.id, 44]]);
        assert.notEqual(person.aidSide, ally.aidSide);
        assert.equal(assistDef.effects[0].amount, 10);
      } else if (event.cast.length === 1) assert.equal(encounter.enemies[0].maxHp, event.id === 'parts-drawer' ? 52 : 24);
      const attack = step(node, verb('attack', person.id), CLIMB_EVENTS);
      const won = finish(attack, fightAction, CLIMB_EVENTS);
      assert.equal(won.scene.kind, 'map');
      assert.equal(won.gold, node.gold);
      assert.equal(climbEventOutcome(won, world, 3).key, person.victoryOutcomeKey);
      if (ally) {
        assert.equal(won.deck.at(-1).id, `bound-${world}-3`);
        assert.equal(won.nextCardId, node.nextCardId);
        assert.deepEqual(won.items, node.items);
      } else if (event.id === 'parts-drawer') assert.equal(won.items.length, node.items.length + 1);
      else if (['two-aprons', 'mirror-practice'].includes(event.id)) {
        assert.equal(won.deck.at(-1).cardId, event.id === 'two-aprons' ? 'slag-bomb' : 'mirror-veil');
        assert.equal(won.nextCardId, node.nextCardId + 1);
      } else {
        assert.deepEqual(won.deck, node.deck);
        assert.deepEqual(won.items, node.items);
      }
    }
  }
});

test('the Dry Sunken Case falls back across makers, never across tiers or through a lethal cost', () => {
  const room = nativeDoor('marsh', 'sunken-case');
  const local = ['ferry-knot', 'mirror-bead', 'opal-spindle', 'reed-strainer'];
  for (const [action, favorite, fallback, payment] of [
    [verb('recover-knot', 'case'), ...local.slice(0, 2), ['hp', 7]],
    [verb('buy-glass', 'case'), ...local.slice(2), ['gold', 55]],
  ]) {
    const empty = { ...room, items: room.items.filter(id => !local.includes(id)) };
    const [resource, amount] = payment;
    assert.equal(step(empty, action, CLIMB_EVENTS).items.at(-1), favorite);
    const oneLeft = { ...empty, items: [...empty.items, favorite] };
    const other = step(oneLeft, action, CLIMB_EVENTS);
    assert.equal(other.items.at(-1), fallback);
    assert.equal(other[resource], oneLeft[resource] - amount);
    const exhausted = { ...empty, items: [...empty.items, favorite, fallback] };
    assert.equal(preview(exhausted, action, CLIMB_EVENTS).reasonKey, 'noUnownedRelic');
    assert.throws(() => step(exhausted, action, CLIMB_EVENTS), /noUnownedRelic/);
    assert.equal(exhausted[resource], empty[resource]);
  }
  const atCost = { ...room, hp: 7 };
  assert.equal(preview(atCost, verb('recover-knot', 'case'), CLIMB_EVENTS).reasonKey, 'notEnoughHp');
});

test('native Kiln Senate seat and public disclosure depend on the final star value', () => {
  for (const withStrip of [false, true]) for (const stars of [0, 6]) {
    const event = nativeDoor('kiln', 'researcher');
    const input = event.items.find(id => CLIMB_RELICS.some(relic => relic.id === id && relic.faction === 'furnace-kin' && relic.rarity === 'common'));
    let state = step(event, withStrip ? verb('trade-common', 'torg', input) : verb('pass'), CLIMB_EVENTS);
    assert.equal(kilnEnding(state), null);
    for (let n = 0; state.scene.kind !== 'previewBoundary'; n++) {
      assert.ok(n < 350);
      if (state.scene.kind === 'stop' && state.scene.world === 'kiln') {
        assert.equal(state.chaosByWorld.kiln, stars);
        assert.equal(hasKilnSenateSeat(state), stars === 0 && withStrip);
        assert.equal(kilnEnding(state).senateSeat, stars === 0 && withStrip);
        assert.equal(kilnEnding(state).publicDisclosure, stars === 6);
      }
      state = step(state, climbAction(state, { events: CLIMB_EVENTS, deliver: stars === 6 }), CLIMB_EVENTS);
    }
    assert.deepEqual(state.chaosByWorld, { kiln: stars, marsh: stars });
  }
});
function goTo(state, world, r, col = 0, events = EVENTS) {
  for (let i = 0; i < 1400; i++) {
    if (state.scene.kind === 'map' && state.scene.world === world && climbReachable(state, events)[col]?.r === r) {
      return select(state, col, events);
    }
    state = step(state, climbAction(state, { events }), events);
  }
  assert.fail(`route did not reach ${world}:${r}:${col}`);
}

function doEvent(state, eventId, action) {
  assert.equal(currentClimbEvent(state, EVENTS).id, eventId);
  return step(state, action);
}

test('Hungover occupies a real draw, survives Extract and retry, then clears atomically on a second node', () => {
  validateCardDef(HUNGOVER.card);
  let state = goTo(start(5), 'kiln', 3, 1);
  const curseId = `card-${state.nextCardId}`;
  const drink = verb('share-a-drink', 'torg');
  const initialGold = state.gold;
  state = doEvent(state, 'researcher', drink);
  assert.equal(state.gold, initialGold + 150);
  assert.equal(climbEventOutcome(state, 'kiln', 3, EVENTS).key, 'share-a-drink');
  const curse = () => state.deck.find(card => card.id === curseId);
  assert.deepEqual(curse(), { id: curseId, cardId: 'hungover', upgraded: false, combatsRemaining: 2, lastCountedNode: null });
  assert.equal(climbUpgrade(state, curseId), null);
  assert.equal(preview(state, verb('remove', null, curseId)).allowed, false);
  state = step(select(state), verb('pass')); // shop
  state = select(state); // required R5
  const rng = state.scene.startRng;
  const states = c => [c.hand, c.drawPile, c.discardPile, c.exhaustPile].flat();
  assert.deepEqual(states(state.scene.combat).find(card => card.id === curseId), { id: curseId, cardId: 'hungover', upgraded: false });
  while (!state.scene.combat.hand.some(card => card.id === curseId)) state = step(state, end);
  const play = { type: 'PLAY_CARD', cardInstanceId: curseId };
  assert.equal(inspectCardPlay(state.scene.combat, curseId).reason, 'Card is unplayable');
  assert.throws(() => step(state, play), /unplayable/);
  state = step(state, verb('extract'));
  assert.equal(curse().combatsRemaining, 2);
  state = select(step(state, verb('enter')));
  assert.deepEqual(state.scene.startRng, rng);
  state = finish(state, () => end);
  assert.equal(state.scene.kind, 'base');
  assert.equal(state.hp, 80);
  assert.equal(curse().combatsRemaining, 1);
  assert.equal(curse().lastCountedNode, 'kiln:5:0');
  assert.equal(state.floors.kiln.rows.at(-1).firstTerminal, 'defeat');
  state = select(step(JSON.parse(JSON.stringify(state)), verb('enter')));
  state = finish(state, () => end);
  assert.equal(curse().combatsRemaining, 1);
  state = finish(select(step(state, verb('enter'))));
  assert.equal(state.scene.kind, 'reward');
  assert.equal(curse().combatsRemaining, 1);
  state = step(state, verb('draft', null, null));
  state = step(select(state), verb('pass')); // R6, not a fight
  state = select(state);
  const messages = [];
  state = finish(state, fightAction, EVENTS, entry => { if (entry.key) messages.push(entry); });
  assert.equal(state.scene.kind, 'reward');
  assert.equal(curse(), undefined);
  assert.deepEqual(messages, [{ operation: 'announcement', ...HUNGOVER_CLEARED, instanceIds: [curseId] }]);
  assert.equal(curseId, `card-${state.nextCardId - 1}`);
  state = step(state, verb('draft', null, climbReward(state, EVENTS)[0]));
  assert.equal(state.deck.at(-1).id, `card-${Number(curseId.slice(5)) + 1}`);
  state = step(select(state), verb('pass')); // R8
  state = select(state);
  assert.ok(!states(state.scene.combat).some(card => card.id === curseId));
});

for (const placement of ['hand', 'drawPile', 'discardPile']) {
  test(`opening assist reserves slot zero by swapping in its actual ${placement}`, () => {
    const items = placement === 'discardPile' ? ['return-spring', 'chalk-line', 'grandpas-flywheel', 'shift-clock',
      'mirror-bead', 'second-face'] : [];
    const state = createClimb({ heroId: 'rogue' });
    state.items = items;
    for (let i = 0; i < (placement === 'hand' ? 2 : 17); i++) {
      state.deck.push({ id: `card-${state.nextCardId++}`, cardId: 'backstab', upgraded: false });
    }
    const ally = { id: 'ally', aidSide: placement === 'discardPile' ? 'chaos' : 'order', name: { en: 'Ally', 'zh-CN': '盟友' } };
    const assistDef = makeClimbAssist('practice', ally);
    validateCardDef(assistDef);
    assert.deepEqual(assistDef.flags, { innate: true, retain: true, exhaust: true });
    assert.equal(assistDef.cost, 0);
    const order = ally.aidSide === 'order';
    assert.equal(assistDef.targetMode, order ? 'self' : 'single-enemy');
    assert.deepEqual(assistDef.effects, [{ type: order ? 'block' : 'attack', amount: 10 }]);
    const hasAssist = instance => instance.id === assistDef.id;
    const options = { assistDef };
    const raw = startCombat(climbCombatSetup(state, normalNode, twinWait, options));
    const actual = startClimbCombat(state, normalNode, twinWait, options).combat;
    const index = raw[placement].findIndex(hasAssist);
    assert.ok(index >= 0, `opening assist fixture in ${placement}`);
    const [assist] = raw[placement].splice(index, 1, ...(placement === 'hand' ? [] : [raw.hand.pop()]));
    raw.hand.unshift(assist);
    assert.deepEqual(actual, raw, 'only opening card placement changed, not RNG or draw count');
    assert.ok(!state.deck.some(hasAssist));
  });
}

const endToLoss = state => finish(state, () => end);

test('event talk/observe are read-only; attack plans, locks, retries and scene rewards are specific to the target', () => {
  let state = goTo(start(2), 'kiln', 3);
  assert.equal(currentClimbEvent(state, EVENTS).id, 'two-hands');
  const before = structuredClone(state);
  for (const action of [verb('talk', 'keeper'), verb('observe', 'fixture')]) {
    const result = preview(state, action);
    assert.ok(result.allowed && result.lore);
    assert.equal(result.command, null);
    assert.throws(() => step(state, action), /read-only/);
  }
  assert.deepEqual(state, before);
  const duel = verb('attack', 'keeper');
  const other = verb('attack', 'shelter-guard');
  assert.equal(preview(state, duel).params.attack.assistDef.targetMode, 'self');
  assert.equal(preview(state, other).params.attack.assistDef.targetMode, 'single-enemy');
  const paid = preview(state, verb('aid-shelter-guard', 'shelter-guard')).params.event.forecast;
  assert.deepEqual(paid[0], { type: 'lose-hp', amount: 4 });
  assert.equal(paid[1].after.duel.hp, 72);
  const bad = step(state, other);
  assert.deepEqual(bad.scene.combat.enemies.map(enemy => enemy.maxHp), [44]);
  assert.equal(bad.scene.combat.hand[0].id, preview(state, other).params.attack.assistDef.id);
  assert.equal(bad.deck.filter(card => floorSkill(card.cardId)).length, 0);
  state = endToLoss(bad);
  assert.equal(state.floors.kiln.rows[2].firstTerminal, 'defeat');
  state = step(state, verb('enter'));
  assert.deepEqual(climbReachable(state, EVENTS).map(node => node.id), ['kiln:3:0']);
  state = select(state);
  assert.equal(preview(state, duel).reasonKey, 'lockedAttackTarget');
  assert.equal(preview(state, verb('aid-keeper', 'keeper')).reasonKey, 'eventAttackLocked');
  const passed = step(state, verb('pass'));
  assert.deepEqual(passed.deck, state.deck);
  assert.equal(passed.gold, state.gold);
  const win = finish(step(state, other));
  assert.equal(win.scene.kind, 'map');
  assert.equal(win.gold, state.gold);
  assert.equal(win.deck.filter(card => floorSkill(card.cardId)).length, 1);
  assert.equal(climbQuotes(win, 'kiln').aid, -1);
  assert.deepEqual(last(win).ops, [['attack', 'shelter-guard'], ['win']]);
});

test('allied pair preserves roster/order; solo prize and Torg have no generic payout', () => {
  const pair = goTo(start(10), 'kiln', 3);
  assert.equal(currentClimbEvent(pair, EVENTS).id, 'two-aprons');
  const plans = ['guard-tutor', 'apprentice'].map(target => preview(pair, verb('attack', target)).params.attack);
  assert.deepEqual(plans[0].encounter, plans[1].encounter);
  assert.deepEqual(plans[0].encounter.enemies.map(enemy => enemy.maxHp), [26, 36]);
  for (const [seed, col, id, command, prize, hp] of [
    [10, 0, 'two-aprons', verb('attack', 'apprentice'), 'slag-bomb', 26],
    [0, 0, 'parts-drawer', verb('attack', 'repair-bot'), 'relic', 52],
    [5, 1, 'researcher', verb('challenge-torg', 'torg'), null, 24],
  ]) {
    const event = goTo(start(seed), 'kiln', 3, col);
    const fight = doEvent(event, id, command);
    assert.equal(fight.scene.combat.enemies[0].maxHp, hp);
    const win = finish(fight);
    assert.equal(win.scene.kind, 'map');
    assert.equal(win.gold, event.gold);
    assert.equal(climbEventOutcome(win, 'kiln', 3, EVENTS).key, 'victory');
    if (prize === 'relic') assert.equal(win.items.length, event.items.length + 1);
    else if (prize) assert.equal(win.deck.at(-1).cardId, prize);
    else {
      assert.deepEqual(win.items, event.items);
      assert.deepEqual(win.deck, event.deck);
    }
  }
});

test('frozen shop survives partial purchase, Extract and re-entry with no sold-slot refill', () => {
  const state = goTo(start(5), 'kiln', 3, 1);
  let current = select(step(state, verb('share-a-drink', 'torg')));
  const stock = climbStock(current);
  const buy = verb('buy', 'relic-a');
  const oldGold = current.gold;
  const firstItem = stock[3];
  const secondItem = stock[4];
  assert.ok(firstItem.id && secondItem.id);
  const savedCommand = { ...preview(current, buy).command, confirmed: true };
  assert.throws(() => dispatchClimb(current, { ...savedCommand, price: 0 }, EVENTS), /unknown field/);
  assert.throws(() => dispatchClimb(current, { ...savedCommand, confirmed: false }, EVENTS), /confirmation/);
  current = step(current, buy);
  assert.equal(current.gold, oldGold - firstItem.price);
  assert.equal(current.items.at(-1), firstItem.id);
  assert.throws(() => dispatchClimb(current, savedCommand, EVENTS), /stale revision/);
  assert.equal(preview(current, buy).reasonKey, 'soldStockSlot');
  current = step(current, verb('buy', 'good'));
  const frozen = climbStock(current);
  assert.deepEqual(frozen[4], secondItem);
  assert.deepEqual(frozen.map(({ sold, ...item }) => item), stock.map(({ sold, ...item }) => item));
  current = step(current, verb('extract'));
  current = select(step(JSON.parse(JSON.stringify(current)), verb('enter')));
  assert.deepEqual(climbStock(current), frozen);
  assert.equal(preview(current, buy).reasonKey, 'soldStockSlot');
});

function duelWin(state) {
  const target = state.scene.world === 'kiln' ? 'colossus' : 'sovereign';
  const result = finish(step(state, verb('attack', target)));
  assert.equal(result.scene.kind, 'reward');
  return result;
}

test('endpoint settlement pays once, preserves pending boss draft, and stops are peaceful with one paid service', () => {
  let state = goTo(start(2), 'kiln', 11);
  assert.equal(state.chaosByWorld.kiln, 3);
  const gold = state.gold;
  const quotes = climbQuotes(state, 'kiln');
  assert.equal(quotes.duel.hp, 78 - 6 * quotes.aid);
  assert.equal(quotes.deliver.gold, 50 + 5 * quotes.aid);
  state = duelWin(state);
  assert.equal(state.chaosByWorld.kiln, 0);
  assert.ok(state.gold >= gold + 108 && state.gold <= gold + 124);
  assert.equal(state.deck.filter(card => floorSkill(card.cardId)).length, 0);
  const bossGold = state.gold;
  const pending = climbReward(state, EVENTS);
  assert.throws(() => step(state, verb('draft', null, 'strike')), /invalidDraft/);
  state = step(step(state, verb('extract')), verb('enter'));
  assert.deepEqual(climbReward(state, EVENTS), pending);
  state = step(state, verb('draft', null, pending[0]));
  assert.deepEqual(state.scene, { kind: 'stop', world: 'kiln' });
  assert.equal(state.gold, bossGold);
  assert.equal(preview(state, verb('draft', null, pending[0])).allowed, false);
  assert.equal(preview(state, verb('attack', 'runesmith')).reasonKey, 'peacefulStop');
  const service = verb('upgrade', 'runesmith', state.deck.find(card => climbUpgrade(state, card.id)).id);
  state = step(state, service);
  assert.equal(state.gold, bossGold - 20);
  assert.ok(state.floors.kiln.stopServiceUsed);
  state = step(step(state, verb('extract')), verb('enter'));
  assert.equal(preview(state, service).reasonKey, 'stopServiceUsed');
  assert.equal(state.floors.marsh.entered, false);
  assert.ok(state.hp < 80);
  state = step(state, verb('next-floor'));
  assert.equal(state.floors.marsh.entered, true);
  assert.equal(state.hp, 80);
  let fight = select(state);
  for (let n = 0; fight.hp === 80; n++) {
    assert.ok(n < 4);
    fight = step(fight, end);
  }
  const extracted = step(fight, verb('extract'));
  assert.ok(extracted.hp < 80);
  state = step(step(extracted, verb('enter')), verb('next-floor'));
  assert.equal(state.hp, extracted.hp);
  assert.deepEqual(climbReachable(state, EVENTS).map(node => node.id), ['marsh:1:0']);
  state = goTo(state, 'marsh', 11);
  const marshQuotes = climbQuotes(state, 'marsh');
  assert.equal(marshQuotes.duel.hp, 107 - 6 * marshQuotes.aid);
  assert.equal(marshQuotes.deliver.gold, 30 + 5 * marshQuotes.aid);
  state = step(duelWin(state), verb('draft', null, null));
  assert.deepEqual(step(state, verb('next-floor')).scene, { kind: 'previewBoundary' });
});

test('a failed Duel can settle by Deliver exactly once, without boss rewards', () => {
  let state = goTo(start(0), 'kiln', 4);
  state = step(step(state, verb('buy', 'good')), verb('pass'));
  // Save every remaining coin for tribute, with no unrelated shop spending.
  state = goTo(state, 'kiln', 11);
  state = endToLoss(step(state, verb('attack', 'colossus')));
  assert.equal(state.chaosByWorld.kiln, 3);
  assert.equal(state.hp, 80);
  state = select(step(state, verb('enter')));
  const deliver = verb('deliver', 'crown-anvil');
  const { gold: tribute } = preview(state, deliver).params.quote;
  const expected = state.gold - tribute + 60;
  state = step(state, deliver);
  assert.equal(state.chaosByWorld.kiln, 6);
  assert.equal(state.gold, expected);
  assert.ok(!state.items.includes('sealed-forge-core'));
  assert.deepEqual(last(state).ops, [['attack', 'colossus'], ['deliver']]);
  assert.deepEqual(state.scene, { kind: 'stop', world: 'kiln' });
  assert.equal(preview(state, verb('attack', 'colossus')).reasonKey, 'peacefulStop');
  assert.equal(preview(state, deliver).allowed, false);
});

function addFixtureCard(state, cardId) {
  return { ...state, deck: [...state.deck, { id: `card-${state.nextCardId}`, cardId, upgraded: false }], nextCardId: state.nextCardId + 1 };
}

test('native and scene combat HP is capped at entry on victory and Extract', () => {
  // Inject the same legal healing card in two low-HP mechanics snapshots so the
  // exits can be compared from above entry HP without depending on damage rolls.
  for (const sceneFight of [false, true]) {
    const initial = sceneFight ? goTo(start(5), 'kiln', 3, 1) : start(0);
    const stocked = addFixtureCard({ ...initial, hp: 30, items: [...initial.items, 'emberspoon'] }, 'forge-tonic');
    const battle = sceneFight ? step(stocked, verb('attack', 'torg')) : select(stocked);
    let heated = battle;
    for (let n = 0; !heated.scene.combat.hand.some(card => card.cardId === 'forge-tonic'); n++) {
      assert.ok(n < 4);
      heated = step(heated, end);
    }
    const tonic = heated.scene.combat.hand.find(card => card.cardId === 'forge-tonic');
    // Reset fixture damage so only carry-out (not HP loss) is under test.
    heated = { ...heated, hp: 60, scene: { ...heated.scene, combat: { ...heated.scene.combat,
      player: { ...heated.scene.combat.player, hp: 60 } } } };
    heated = step(heated, { type: 'PLAY_CARD', cardInstanceId: tonic.id });
    assert.equal(heated.hp, 63);
    assert.equal(step(heated, verb('extract')).hp, 30);
    const won = finish(heated);
    assert.notEqual(won.scene.kind, 'base');
    assert.equal(won.hp, 30);
  }
});

test('fresh and carry use the exact native schema, and conversion does not heal or pay', () => {
  const fresh = createClimb({ heroId: 'rogue' });
  assert.deepEqual(Object.keys(fresh), ['schema', 'mode', 'rules', 'origin', 'campaignId', 'revision', 'seed', 'heroId', 'hp',
    'gold', 'deck', 'nextCardId', 'items', 'chaosByWorld', 'floors', 'scene']);
  assert.equal(fresh.gold, 99);
  assert.equal(fresh.hp, 70);
  assert.equal(fresh.nextCardId, fresh.deck.length + 1);
  const v3 = { ...createV3(), hp: 37, gold: 0, items: [CIPHER_STRIP], revision: 10 };
  const carry = carryClimb(v3);
  assert.deepEqual(Object.keys(carry), Object.keys(fresh));
  assert.deepEqual(carry.origin, { kind: 'carry', v3 });
  assert.notEqual(carry.origin.v3, v3);
  assert.equal(step(carry, verb('enter')).hp, 37);
  assert.equal(carry.gold, 0);
});

test('event and rest forecasts show actual capped recovery and upgrade diffs; refusal has no cost', () => {
  const ladle = goTo(start(0), 'kiln', 3, 1);
  assert.equal(currentClimbEvent(ladle, EVENTS).id, 'ladle');
  const hurt = { ...ladle, hp: 65 };
  const tin = verb('buy-tin', 'fixture');
  const forecast = preview(hurt, tin);
  assert.deepEqual(forecast.params.event.forecast, [
    { type: 'gold', amount: -25 }, { type: 'heal-roll', outcomes: [{ heal: 12, probability: 0.5 }, { heal: 15, probability: 0.5 }] },
  ]);
  assert.deepEqual(preview(hurt, tin), forecast);
  const healed = step(hurt, tin);
  assert.ok([77, 80].includes(healed.hp));
  assert.equal(healed.gold, hurt.gold - 25);
  assert.deepEqual(step(JSON.parse(JSON.stringify(hurt)), tin), healed);
  assert.equal(step(hurt, verb('eat', 'cook')).hp, 73);
  const hammer = goTo(start(1), 'kiln', 3);
  const upgrade = verb('hot-blank', 'fixture', 'card-1');
  const nonlethalBoundary = { ...hammer, hp: 6 };
  assert.equal(preview(nonlethalBoundary, upgrade).reasonKey, 'notEnoughHp');
  assert.throws(() => step(nonlethalBoundary, upgrade), /notEnoughHp/);
  assert.deepEqual(last(nonlethalBoundary).ops, []);
  const barely = { ...hammer, hp: 7 };
  const [{ amount }, { before, after }] = preview(barely, upgrade).params.event.forecast;
  assert.equal(amount, 6);
  assert.equal(before.effects[0].amount, 6);
  assert.equal(after.effects[0].amount, 9);
  assert.equal(step(barely, upgrade).hp, 1);
  assert.equal(step(barely, upgrade).deck[0].upgraded, true);
  assert.equal(preview(hammer, verb('attack', 'fixture')).reasonKey, 'wrongTarget');
  for (const [hero, amount] of [['warrior', 24], ['rogue', 21]]) {
    const rest = { ...goTo(start(1, hero), 'kiln', 8), hp: 29 };
    const heal = verb('rest', null, null);
    const smith = verb('rest', null, rest.deck.find(card => climbUpgrade(rest, card.id)).id);
    assert.equal(preview(rest, heal).params.heal, amount);
    assert.equal(preview({ ...rest, hp: getHeroClass(hero).maxHp - 3 }, heal).params.heal, 3);
    const recovered = step(rest, heal);
    assert.equal(recovered.hp, 29 + amount);
    assert.equal(preview(recovered, heal).allowed, false);
    const improved = step(rest, smith);
    assert.equal(improved.hp, 29);
    assert.equal(improved.deck.find(card => card.id === smith.selection).upgraded, true);
    assert.deepEqual(last(improved).ops, [['rest', smith.selection]]);
  }
});

test('aid caps and purges by bound skill definition even when the permanent allocator has gaps', () => {
  const state = goTo(start(2), 'kiln', 3);
  const aid = verb('aid-shelter-guard', 'shelter-guard');
  const fromGap = { ...state, nextCardId: state.nextCardId + 4 };
  const paid = step(fromGap, aid);
  assert.equal(paid.hp, fromGap.hp - 4);
  assert.equal(climbQuotes(paid, 'kiln').aid, 1);
  assert.equal(step(paid, verb('extract')).deck.some(card => floorSkill(card.cardId)), false);
  const capped = { ...fromGap, deck: [...fromGap.deck,
    { id: 'bound-kiln-3', cardId: 'kiln-brace-drill', upgraded: false },
    { id: 'bound-kiln-6', cardId: 'kiln-brace-drill', upgraded: false }] };
  assert.deepEqual(climbQuotes(capped, 'kiln'), {
    aid: 2, duel: { kind: 'duel', hp: 66 }, deliver: { kind: 'deliver', itemId: 'sealed-forge-core', quantity: 1, gold: 60 },
  });
  assert.equal(preview(capped, aid).reasonKey, 'unavailableAid');
  const combat = preview(capped, verb('attack', 'keeper')).params.attack;
  assert.equal(combat.forecast[0].cardId, null);
  assert.equal(combat.forecast[0].reasonKey, 'unavailableAid');
  assert.ok(combat.assistDef, 'the temporary ally is not an owned bound skill');
});
