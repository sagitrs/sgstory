import assert from 'node:assert/strict';
import * as api from '../../src/engine/arc-run.js';
import { attackDamage, getEnemyIntent } from '../../src/engine/effects.js';
import { inspectTowerPlay } from '../../src/engine/tower-combat.js';
import { createArcStore } from '../../src/ui/arc-storage.js';
import { choose } from '../../tools/overhaul/policies.mjs';
import { campaignCase } from './arc-campaigns.js';
import { key, project, rootOf, unpack } from './arc-journeys.mjs';

// revision is the installed prefix. Only physical page input may advance it
// to captureRevision for the formal image.
export const FORMAL_STATES = Object.freeze([
  ['01-warrior-draft', 'E3.2', 'S', 5, 'grit'],
  ['02-rogue-draft', 'E3.2', 'S-rogue', 13, 'venom-blade'],
  ['03-relic-detail', 'E3.3', 'S', 5, 'grit, relic detail'],
  ['04-chisel', 'E3.3', 'chisel', 64, 'thousand-forge-chisel'],
  ['05-inspector-return', 'E3.4', 'S', 42, 'Deck, Draw, Relics, Deck'],
  ['06-doors-escort', 'E3.5', 'S', 28, '1/2 seals'],
  ['07-shop-shortfall', 'E3.5', 'S0', 22, 'smith first target', 23],
  ['08-bardin', 'E3.6', 'S', 16, 'post-contract'],
  ['09-campfire', 'E3.6', 'S', 37, '69 → 80'],
  ['10-legacy-pairs', 'E3.7', 'S', 47, 'card-11, card-12, strike, defend'],
  ['11-rivet-impact', 'E3.7', 'refit', 54, 'card-12, END, card-12 → player', 57, 80],
  ['12-keepsake', 'E3.8', 'keepsake', 492, 'lim, strike, deliver'],
].map(([id, owner, name, revision, shot, captureRevision = revision, frameMs = null]) => {
  const seed = name.startsWith('S') && name !== 'S0' ? '0' : 0;
  return Object.freeze({ id, owner, name, revision, shot, captureRevision, frameMs,
    seed, seedType: typeof seed, job: name === 'S-rogue' ? 'rogue' : 'warrior' });
}));

export const ENDINGS = ['duel', 'escort'].flatMap((policy, i) =>
  ['bardin', 'ilen', 'lim'].map((personId, j) => ({
    policy, floor: 23 + j * 3, revision: [[263, 457, 674], [180, 329, 492]][i][j],
    letter: { act: j + 1, personId, cardId: 'strike', outcome: i ? 'deliver' : 'duel-win',
      changeId: [['kiln-order', 'tide-gate', 'bell-watch'], ['kiln-supply', 'tide-ferry', 'bell-answer']][i][j] },
  })));
export const ending = (policy, floor) => fixture('ending', { policy, floor });

// campaignCase uses mixed for letter3. Keep its combat observation identical
// when continuing the same policy across all three acts.
function decision(state, policy) {
  const leg = api.arcTower(state).activeLeg;
  const scene = leg?.scene, combat = scene?.combat, player = combat?.player;
  const targets = combat?.enemies.filter(e => e.hp > 0).map(e => ({
    id: e.id, hp: e.hp, block: e.block, statuses: e.statuses,
    incoming: e.id === scene.sidecar.stunTarget ? 0 : getEnemyIntent(e).effects.reduce((n, effect) =>
      n + (effect.type === 'attack' ? attackDamage(effect.amount, e, player) * (effect.hits ?? 1) : 0), 0),
  }));
  return choose(policy, { view: api.arcPublic(state), hand: combat?.hand, targets, offers: {
    deck: leg?.deck, draft: scene?.draft, guarded: scene?.inputs?.some(([op]) => op === 'arc-guard'),
    gold: leg && leg.principalLeft + leg.earnedLeft,
  }, inspect(id, target) {
    const { targetMode, reason, card, mode, cost, claspBlock, hpCostBreakdown, temperTargets } =
      inspectTowerPlay(scene, id, target, leg.combatItems);
    return { targetMode, reason, card, mode, cost, claspBlock, hpCostBreakdown, player, temperCount: temperTargets.length };
  } });
}

const routes = {
  S: ['legacy', '0', 'warrior', 47], 'S-rogue': ['legacy', '0', 'rogue', 13],
  S0: ['shop', 0, 'warrior', 22], chisel: ['letter3', 0, 'warrior', 64],
  refit: ['refit', 0, 'warrior', 54],
};
const plans = new Map(), saved = new Map();

// Accept formal IDs, named prefixes, or another real campaignCase name.
// Custom tails are intents, never serialized entries or state patches.
export async function fixture(name, opts = {}) {
  const formal = FORMAL_STATES.find(f => f.id === name);
  if (formal) return fixture(formal.name, { revision: formal.revision, ...opts });
  if (name === 'keepsake') return fixture('ending', { policy: 'escort', floor: 29, ...opts });
  const target = name === 'ending' && ENDINGS.find(e => e.policy === opts.policy && e.floor === opts.floor);
  if (name === 'ending') assert.ok(target, 'expected duel/escort and floor 23/26/29');
  const [route, seed, job, count] = routes[name] ?? (target ?
    ['quick', 0, 'warrior', target.revision] : [name, opts.seed ?? 0, opts.job ?? 'warrior']);
  const planKey = JSON.stringify([route, seed, job]);
  if (!plans.has(planKey)) plans.set(planKey, campaignCase(route, { seed, job }));
  const plan = plans.get(planKey);
  const revision = opts.revision ?? count ?? plan.commands.length;
  assert.ok(Number.isSafeInteger(revision) && revision >= 0);
  const id = JSON.stringify([name, planKey, revision, target?.policy]);
  if (opts.intents) return structuredClone(await build(plan, name, revision, target, opts.intents));
  if (!saved.has(id)) saved.set(id, build(plan, name, revision, target, []));
  return structuredClone(await saved.get(id));
}

async function build(plan, name, revision, target, intents) {
  const { init } = plan, { seed, initialJobId: job } = init;
  const data = new Map(), commands = [];
  let meta, state = api.createArc(init);
  const store = createArcStore({ getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }, api,
    { exclusive: operation => operation(meta, next => { meta = next; }) });
  const session = await store.open({ raw: null, generation: null });
  assert.equal((await session.start(init, { replace: false })).status, 'saved');
  const tails = {
    refit: [{ type: 'ARC', op: 'refit', id: 'card-12' }, { type: 'END_TURN' },
      { type: 'PLAY_CARD', cardInstanceId: 'card-12', targetId: 'player' }],
    S0: [{ type: 'ARC', op: 'smith', id: 'card-11', confirmed: true }],
  };
  let lastGold;
  for (let i = 0; i < revision + intents.length; i++) {
    const leg = api.arcTower(state).activeLeg;
    if (leg) lastGold = leg.principalLeft + leg.earnedLeft;
    const expected = i < revision && plan.commands[i];
    let intent;
    if (i >= revision) intent = intents[i - revision];
    else if (expected) {
      const { campaignId, revision, ...input } = expected;
      intent = input;
    } else if (target || name === 'S') intent = decision(state, target?.policy ?? 'escort');
    else intent = tails[name]?.[i - plan.commands.length];
    assert.ok(intent, 'prefix beyond ' + name + ' at ' + i);
    const { command, reasonKey } = api.quoteArc(state, intent);
    assert.ok(command, name + ' at ' + i + ' ' + reasonKey);
    if (expected) assert.deepEqual(command, expected);
    state = api.stepArc(state, command).state;
    assert.equal((await session.commit(command)).status, 'saved');
    commands.push(command);
    if (target && i + 1 === target.revision) assert.deepEqual(api.arcPublic(state).letter, target.letter);
  }
  const root = data.get(key);
  data.delete(key);
  const bytes = { root, parts: [...data].sort() };
  assert.equal(rootOf(bytes).revision, commands.length);
  assert.deepEqual(unpack(bytes).map(e => e.command), commands);
  const replay = project(api, bytes);
  assert.deepEqual(replay.state, state);
  const { depth, row, scene, pending, contract, letter, legacy, choices, doors } = replay.view;
  const leg = api.arcTower(state).activeLeg;
  const summary = { depth, row, scene, pending, contract, letter, doors, kilnBranch: state.actor.kilnBranch,
    hp: leg?.scene.combat?.player.hp ?? leg?.hp ?? null, gold: leg ? leg.principalLeft + leg.earnedLeft : lastGold,
    cards: leg?.deck ?? legacy?.cards ?? [], draft: leg?.scene.draft ?? [],
    prices: choices.filter(c => c.cost?.gold).map(c => c.cost.gold) };
  if (!intents.length) verify(name, revision, summary);
  return { name, seed, seedType: typeof seed, job, init, commands, revision: commands.length, summary, ...bytes };
}

// Pin the authored checkpoints independently of the campaign policy.
function verify(name, revision, s) {
  if (name === 'S') {
    const expected = {
      5: [1, 'reward', 72, 14], 16: [3, 'event', 70, 31], 28: [6, 'map', 69, 20],
      37: [8, 'rest', 69, 36], 38: [9, 'fight', 80, 36], 42: [9, 'fight', 80, 36],
      44: [10, 'rest', 80, 50], 45: [11, 'endpoint', 80, 50], 46: [11, 'endpoint', 80, 20],
      47: [null, 'camp', null, 20],
    }[revision];
    if (expected) assert.deepEqual([s.row, s.scene, s.hp, s.gold], expected);
    if (revision === 5) assert.deepEqual(s.draft, ['grit', 'kiln-tap', 'twin-cut']);
    if (revision === 16) assert.ok(s.contract.accepted);
    if (revision === 28) assert.deepEqual([s.doors.length, s.contract.stamps, s.contract.required], [2, [5], 2]);
    if (revision === 47) {
      assert.deepEqual([s.kilnBranch, s.depth, s.pending.kind], ['deliver', 'tower:22', 'legacy']);
      assert.deepEqual(['card-11', 'card-12', 'card-13'].map(id => {
        const card = s.cards.find(c => c.id === id);
        return [card.cardId, card.upgraded];
      }), [['twin-cut', true], ['grit', false], ['twin-cut', false]]);
    }
  }
  if (name === 'S-rogue' && revision === 13) assert.deepEqual(s.draft, ['venom-blade', 'kiln-tap', 'deadly-flask']);
  if (name === 'S0' && revision === 22) assert.deepEqual([s.gold, s.prices], [30, [25, 30, 50, 50, 125, 200]]);
  if (name === 'S0' && revision === 23) assert.equal(s.gold, 5);
  if (name === 'chisel' && revision === 64)
    assert.deepEqual([s.depth, s.scene, s.draft[1]], ['tower:21', 'clear', 'thousand-forge-chisel']);
  if (name === 'refit' && revision === 54) assert.ok(s.pending.kind === 'refit' && s.pending.ids.includes('card-12'));
}
