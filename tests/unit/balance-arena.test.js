import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { endTurn, playCard, startCombat } from '../../src/engine/combat.js';
import { getActionCards, getRunCardDefinitions } from '../../src/engine/run.js';
import { createRng } from '../../src/engine/rng.js';
import { getReachableNodeIds } from '../../src/engine/topology.js';
import { createDefaultWorldRegistry } from '../../src/worlds/index.js';
import { NoviceBot } from '../../tools/balance/bots/novice.mjs';
import { TurnSearchBot } from '../../tools/balance/bots/turn-search.mjs';
import { runEpisode } from '../../tools/balance/interface.mjs';
import { aggregateEpisodes, formatJson, formatMarkdown } from '../../tools/balance/metrics.mjs';
import { parseArgsForArena, runArena } from '../../tools/balance/run.mjs';

const registry = createDefaultWorldRegistry();
const cards = getRunCardDefinitions(registry, 'warrior');
const target = 'enemy-1';
const ctx = () => ({ memory: {} });
const move = (combat, context) => TurnSearchBot.chooseAction({ phase: 'combat', combat }, context);
const play = (combat, action) => playCard(combat, action.cardInstanceId, action.targetId);

function puzzle(ids, { hp = 9, enemyHp = 20, thorns = 0, attack = 24, energy = 3, draw = ids.length } = {}) {
  return startCombat({ player: { hp, maxHp: hp, maxEnergy: energy, drawPerTurn: draw, maxHandSize: 10 }, cards,
    deck: ids.map(cardId => ({ id: cardId, cardId, upgraded: false })), rng: createRng(15).serialize(),
    encounter: { enemies: [{ id: 'dummy', name: 'Dummy', maxHp: enemyHp, statuses: { thorns }, intents: [attack ?
      { type: 'attack', name: 'Hit', effects: [{ type: 'attack', amount: attack }] } : { type: 'wait', name: 'Wait', effects: [] }] }] },
  });
}

test('Turn Search discovers Vulnerable and Strength setup before multi-hit lethal', () => {
  for (const [setup, burst, setupTarget] of [['breaching-blow', 'twin-cut', target], ['grit', 'blade-flurry', 'player']]) {
    const combat = puzzle([setup, burst]);
    assert.equal(endTurn(playCard(playCard(combat, burst, target), setup, setupTarget)).phase, 'defeat');
    const context = ctx();
    const first = move(combat, context);
    assert.deepEqual(first, { type: 'PLAY_CARD', cardInstanceId: setup, targetId: setupTarget });
    const next = play(combat, first);
    assert.equal(context.memory.turnPlan.plan.length, 1, 'the deterministic suffix should be cached');
    const second = move(next, context);
    assert.equal(second.cardInstanceId, burst);
    assert.equal(play(next, second).phase, 'victory');
    assert.equal(combat.hand.length, 2, 'search must not mutate the live combat');
  }
});

test('Turn Search avoids lethal Thorns, including a double KO, and can block before lethal', () => {
  const exposed = puzzle(['strike'], { hp: 2, enemyHp: 6, thorns: 3, attack: 0 });
  assert.equal(playCard(exposed, 'strike', target).phase, 'defeat');
  assert.deepEqual(move(exposed, ctx()), { type: 'END_TURN' });
  const guarded = puzzle(['strike', 'defend'], { hp: 2, enemyHp: 6, thorns: 3 });
  const context = ctx();
  const first = move(guarded, context);
  assert.equal(first.cardInstanceId, 'defend');
  const next = play(guarded, first);
  assert.equal(play(next, move(next, context)).phase, 'victory');
});

test('Turn Search kills the attacking foe rather than an idle target', () => {
  const combat = puzzle(['strike'], { enemyHp: 6 });
  const attacker = combat.enemies[0];
  combat.enemies = [{ ...attacker, id: 'enemy-2', definition: { ...attacker.definition,
    intents: [{ type: 'wait', name: 'Wait', effects: [] }] } }, attacker];
  assert.equal(endTurn(playCard(combat, 'strike', 'enemy-2')).phase, 'defeat');
  assert.equal(move(combat, ctx()).targetId, target);
});

test('Turn Search applies poison before the enemy intent and stops its cached plan at a draw', () => {
  const poisoned = puzzle(['strike'], { enemyHp: 2, thorns: 10 });
  poisoned.enemies[0].statuses.poison = 2;
  assert.deepEqual(move(poisoned, ctx()), { type: 'END_TURN' });
  assert.equal(endTurn(poisoned).phase, 'victory');
  for (const revealed of ['strike', 'twin-cut']) {
    const combat = puzzle(['first-spark', revealed], { energy: 0, draw: 1, enemyHp: 6 });
    const context = ctx();
    const first = move(combat, context);
    assert.equal(first.cardInstanceId, 'first-spark');
    assert.equal(context.memory.turnPlan.plan.length, 0);
    const next = play(combat, first);
    const second = move(next, context);
    assert.equal(second.cardInstanceId, revealed);
    assert.equal(play(next, second).phase, 'victory');
  }
});

test('Turn Search handles end-of-turn HP loss, a playable status, and a Special setup', () => {
  const combat = puzzle(['cinder-burn', 'greed-debt', 'slag-gunk', 'kiln-brand', 'strike'],
    { hp: 3, enemyHp: 9, attack: 0 });
  assert.equal(endTurn(combat).phase, 'defeat');
  const context = ctx();
  const setup = move(combat, context);
  assert.equal(setup.cardInstanceId, 'kiln-brand');
  const ready = play(combat, setup);
  assert.equal(play(ready, move(ready, context)).phase, 'victory');
  // Give the playable status a trigger too: beam candidates with and without
  // it must not share the same end-of-turn prediction.
  const clog = puzzle(['cinder-burn', 'greed-debt', 'slag-gunk'], { hp: 4, attack: 0 });
  clog.cards.find(card => card.id === 'slag-gunk').endTurnInHand = [{ type: 'lose-hp', amount: 2 }];
  assert.equal(endTurn(clog).phase, 'defeat');
  const purge = move(clog, ctx());
  assert.equal(purge.cardInstanceId, 'slag-gunk');
  assert.equal(endTurn(play(clog, purge)).player.hp, 1);
});

test('the arena is deterministic for three seeds in every supported hero/bot pair', () => {
  const config = parseArgsForArena(['--seeds', '3']);
  const episodes = runArena(config);
  const withoutTiming = rows => rows.map(({ elapsedMs, ...row }) => row);
  assert.equal(episodes.length, 24);
  const repeated = runArena({ ...config, seeds: 1 });
  assert.deepEqual(withoutTiming(episodes.filter(run => run.seed === config.startSeed)), withoutTiming(repeated));
  for (const run of episodes) {
    assert.ok(['victory', 'defeat'].includes(run.outcome), run.error ?? run.outcome);
    assert.equal(run.returnedToBase, true);
    assert.ok(run.finalFloor >= 21 && run.finalFloor <= 23);
    assert.ok(run.finalHp <= run.maxHp && run.lowestHpRatio >= 0 && run.lowestHpRatio <= run.finalHp / run.maxHp);
    assert.equal(run.encounters.filter(fight => fight.won).length, run.battlesWon);
    assert.equal(run.encounters.reduce((sum, fight) => sum + fight.turns, 0), run.totalTurns);
    assert.deepEqual(run.cards.wonWithCard, run.outcome === 'victory' ? run.cards.inFinalDeck : []);
  }
  const report = aggregateEpisodes(episodes);
  assert.deepEqual(JSON.parse(formatJson(report)), report);
  assert.equal(report.winRateMatrix.length, 8);
  assert.equal(report.cardAudit.length, 10);
  for (const group of report.cardAudit.filter(group => group.pool === 'non-draft')) {
    assert.equal(group.cards.length, 8);
    assert.ok(group.cards.every(card => card.pickRate === null && card.flags.length === 0));
    assert.ok(group.cards.filter(card => card.type === 'status').every(card => card.finalDecks === 0));
  }
  assert.ok(report.encounterLethality.some(row => row.nodeType === 'boss'));
  assert.equal(report.adoptionSummary.length, 3);
  const md = formatMarkdown(report);
  for (const heading of ['Hero × Bot Win-Rate Matrix', 'Card Strength Audit', 'Encounter / Elite / Boss Lethality & HP-Drain',
    'Class vs World Specialty 50/50 Adoption Summary']) assert.ok(md.includes(heading));
});

test('offers are counted once per scene; purchases, rewards and event grants are picked', () => {
  const offers = {}, picked = {}, pickedFromOffers = {}, played = {};
  const bump = (counter, id) => { counter[id] = (counter[id] ?? 0) + 1; };
  const visits = new Set();
  let shops = 0, rewards = 0, buys = 0, shopActions = 0, eventGains = 0;
  const bot = { ...NoviceBot, chooseAction(state, context) {
    if (state.phase === 'map') {
      const nodes = getReachableNodeIds(state.graph, state.currentNodeId, state.visitedNodeIds)
        .map(id => state.graph.nodes.find(node => node.id === id));
      const preferred = nodes.find(node => state.floor >= 22 && node.type === 'event') ?? nodes.find(node => node.type === 'shop');
      if (preferred) return { type: 'SELECT_NODE', nodeId: preferred.id };
    }
    if (state.phase === 'shop' || state.phase === 'reward') {
      const actions = getActionCards(state);
      const isShop = state.phase === 'shop';
      const visit = `${state.phase}/${state.currentNodeId}`;
      const offersNow = actions.filter(card => card.command.type === (isShop ? 'BUY_CARD' : 'TAKE_REWARD'));
      if (!visits.has(visit)) {
        visits.add(visit);
        for (const { command } of offersNow) bump(offers, command.cardId);
        if (isShop) shops++;
        else if (offersNow.length) rewards++;
      }
      if (isShop) shopActions++;
      const take = offersNow.find(card => !isShop || card.price <= state.player.gold);
      if (take) {
        if (isShop) buys++;
        bump(picked, take.command.cardId);
        bump(pickedFromOffers, take.command.cardId);
        return take.command;
      }
      return { type: isShop ? 'LEAVE_SHOP' : 'SKIP_REWARD' };
    }
    if (state.phase === 'blessing') {
      const pack = state.registry.find(pack => pack.floor === state.floor);
      const blessing = pack.pools.blessings.find(def => def.effects?.some(effect => effect.type === 'card'));
      bump(picked, blessing.effects.find(effect => effect.type === 'card').cardId);
      return { type: 'CHOOSE_BLESSING', blessingId: blessing.id };
    }
    if (state.phase === 'event') {
      const contentId = state.graph.nodes.find(node => node.id === state.currentNodeId).contentId;
      const event = state.registry.find(pack => pack.floor === state.floor).pools.events.find(def => def.id === contentId);
      const grant = event.choices.find(choice => choice.effects.some(effect => effect.type === 'card') &&
        choice.effects.every(effect => (effect.type !== 'lose-hp' || effect.amount < state.player.hp) &&
          (effect.type !== 'gold' || effect.amount >= -state.player.gold)));
      if (grant) {
        eventGains++;
        bump(picked, grant.effects.find(effect => effect.type === 'card').cardId);
        return { type: 'CHOOSE_EVENT', choiceId: grant.id };
      }
    }
    const action = NoviceBot.chooseAction(state, context);
    if (state.phase === 'combat' && action.type === 'PLAY_CARD') {
      bump(played, state.combat.hand.find(card => card.id === action.cardInstanceId).cardId);
    }
    return action;
  } };
  const run = runEpisode({ seed: 0, heroId: 'warrior', bot });
  assert.ok(run.returnedToBase, run.error ?? run.outcome);
  assert.ok(shops > 0 && rewards > 0 && buys > 0 && shopActions > shops && eventGains > 0,
    `fixture must cover each source: ${JSON.stringify({ shops, rewards, buys, shopActions, eventGains })}`);
  assert.deepEqual({ ...run.cards.offered }, offers);
  assert.deepEqual({ ...run.cards.picked }, picked);
  assert.deepEqual({ ...run.cards.pickedFromOffers }, pickedFromOffers);
  assert.deepEqual({ ...run.cards.played }, played);
});

test('runner distinguishes action-budget softlocks from bot crashes', () => {
  const softlock = runEpisode({ seed: 0, heroId: 'warrior', bot: NoviceBot, maxActions: 1 });
  assert.equal(softlock.outcome, 'softlock');
  assert.equal(softlock.actionsTaken, 1);
  assert.equal(softlock.returnedToBase, false);
  const bot = { ...NoviceBot, chooseAction() { throw new Error('test failure'); } };
  const crashed = runEpisode({ seed: 0, heroId: 'warrior', bot });
  assert.equal(crashed.outcome, 'crash');
  assert.equal(crashed.error, 'test failure');
});

test('aggregate diagnostics flag strong/weak cards and dangerous fights with sufficient samples', () => {
  const episodes = Array.from({ length: 24 }, (_, seed) => {
    const won = seed < 12;
    const cardId = won ? 'grit' : 'twin-cut';
    return { seed, heroId: 'warrior', botId: 'fixture', outcome: won ? 'victory' : 'defeat', finalFloor: 23,
      finalHp: won ? 20 : 0, maxHp: 80, lowestHpRatio: won ? 0.25 : 0, battlesWon: won ? 1 : 0, totalTurns: 3, elapsedMs: 1,
      cards: { offered: { [cardId]: 1, cleave: 1 }, picked: { [cardId]: 1 }, pickedFromOffers: { [cardId]: 1 },
        played: { [cardId]: 2 }, inFinalDeck: [cardId], wonWithCard: won ? [cardId] : [] },
      deckOrigins: { starter: 9, class: 1, world: { 21: 0, 22: 0, 23: 0 } },
      encounters: [{ encounterId: 'celestial-arbiter-fight', encounterName: 'The Celestial Arbiter', nodeType: 'boss',
        floor: 23, hpLost: won ? 10 : 70, turns: 3, won, diedHere: !won }] };
  });
  const report = aggregateEpisodes(episodes);
  const audit = Object.fromEntries(report.cardAudit[0].cards.map(card => [card.cardId, card]));
  assert.equal(audit.grit.winRateDelta, 0.5);
  assert.deepEqual(audit.grit.flags, ['OP candidate']);
  assert.equal(audit['twin-cut'].winRateDelta, -0.5);
  assert.deepEqual(audit['twin-cut'].flags, ['Weak/Trap candidate']);
  assert.equal(audit.cleave.pickRate, 0);
  assert.deepEqual(audit.cleave.flags, ['Weak/Trap candidate']);
  const fight = report.encounterLethality.find(row => row.encounterId === 'celestial-arbiter-fight');
  assert.equal(fight.deathRate, 0.5);
  assert.equal(fight.avgHpLost, 40);
  assert.deepEqual(fight.flags, ['Overtuned spike']);
  assert.equal(report.adoptionSummary[0].classShare, 1);
});

test('the CLI validates flags and writes nested JSON output', () => {
  const config = parseArgsForArena(['--seeds', '3', '--start-seed', '41', '--heroes', 'rogue',
    '--bots', 'novice,archetypes,search,turn-search', '--format', 'json']);
  assert.equal(config.seeds, 3);
  assert.equal(config.startSeed, 41);
  assert.deepEqual(config.heroes, ['rogue']);
  assert.equal(config.bots.length, 6);
  assert.equal(config.format, 'json');
  assert.equal(parseArgsForArena([]).seeds, 100);
  assert.equal(parseArgsForArena(['--start-seed', '-5']).startSeed, -5);
  assert.throws(() => parseArgsForArena(['--seeds', '0']), /safe integer/);
  assert.throws(() => parseArgsForArena(['--heroes', 'warrior', '--bots', 'rogue-poison']), /No eligible/);
  assert.throws(() => parseArgsForArena(['--bots', 'unknown']), /Unknown bot/);
  assert.throws(() => parseArgsForArena(['--format', 'csv']), /md or json/);
  const temp = mkdtempSync(join(tmpdir(), 'sgstory-balance-test-'));
  try {
    const out = join(temp, 'nested', 'report.json');
    const cli = fileURLToPath(new URL('../../tools/balance/run.mjs', import.meta.url));
    const summary = execFileSync(process.execPath, [cli, '--seeds', '1', '--start-seed', '41', '--heroes', 'rogue',
      '--bots', 'rogue-poison', '--format', 'json', '--out', out], { encoding: 'utf8' });
    assert.match(summary, /Wrote .*0 crashes, 0 softlocks/);
    const report = JSON.parse(readFileSync(out, 'utf8'));
    assert.deepEqual(report.seedRange, { startSeed: 41, seeds: 1 });
    assert.equal(report.totals.attempts, 1);
    assert.equal(report.winRateMatrix[0].botId, 'rogue-poison');
  } finally {
    rmSync(temp, { force: true, recursive: true });
  }
});
