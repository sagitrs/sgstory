import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attackDamage, getEnemyIntent, getCardDefinition, previewCardPlay, statusAmount } from '../../src/engine/effects.js';
import { createRun, createRunReceipt, dispatch, getActionCards, getActiveModifiers, getRemovalPrice } from '../../src/engine/run.js';
import { deserializeState, replayRun, serializeState } from '../../src/engine/serialize.js';

const drop = (cardInstanceId, targetId) => ({ type: 'PLAY_CARD', cardInstanceId, targetId });
const simple = type => ({ type });
const done = state => ['victory', 'defeat'].includes(state.phase);

function combatAction(state) {
  const { combat } = state;
  const { player } = combat;
  const foes = combat.enemies.filter(enemy => enemy.hp > 0);
  const endBlock = statusAmount(player, 'metallicize') + getActiveModifiers(state).reduce((sum, modifier) =>
    sum + (modifier.hooks?.onTurnEnd ?? []).reduce((gain, effect) => gain + (effect.type === 'block' ? effect.amount : 0), 0), 0);
  const attacks = enemy => getEnemyIntent(enemy).effects.filter(effect => effect.type === 'attack');
  const incoming = (enemy, weak = 0) => attacks(enemy).reduce((sum, effect) => sum +
    attackDamage(effect.amount, { statuses: { ...enemy.statuses, weak: weak + statusAmount(enemy, 'weak') } }, player) *
    (effect.hits ?? 1), 0);
  const threatened = Math.max(0, foes.reduce((sum, enemy) => sum +
    (statusAmount(enemy, 'poison') >= enemy.hp ? 0 : incoming(enemy)), 0) - player.block - endBlock);
  const defense = threatened >= player.hp ? 4 : player.hp < 25 ? 1.7 : 1.25;
  const turnsLeft = Math.min(5, 1 + foes.reduce((hp, enemy) => hp + enemy.hp, 0) / 22);
  let best = { score: 0, action: simple('END_TURN') };

  for (const instance of combat.hand) {
    const card = getCardDefinition(combat, instance);
    if (card.cost === null || card.cost > player.energy) continue;
    const targets = card.targetMode === 'single-enemy' ? foes.map(enemy => enemy.id) : [null];
    for (const targetId of targets) {
      const preview = previewCardPlay(state, instance.id, targetId);
      let kills = 0;
      let damage = 0;
      let prevented = 0;
      for (const result of preview.targets) {
        const foe = foes.find(enemy => enemy.id === result.id);
        if (!foe) continue;
        const stats = result.statusesApplied;
        const existingPoison = statusAmount(foe, 'poison');
        const before = Math.max(0, foe.hp - result.hpLoss);
        const after = Math.max(0, before - existingPoison - (stats.poison ?? 0));
        const poisoned = Math.min(Math.max(0, before - existingPoison), (stats.poison ?? 0) * 2.1);
        damage += result.hpLoss + poisoned + result.blocked * 0.35 + (after ? (stats.vulnerable ?? 0) * 2.2 : 0);
        if (after === 0 && existingPoison < foe.hp) {
          kills++;
          prevented += incoming(foe);
        } else if (after) {
          prevented += incoming(foe) - incoming(foe, stats.weak ?? 0);
        }
      }
      const stats = preview.playerStatusesApplied;
      const surplus = player.retainBlock ? Math.max(0, preview.blockGain - threatened) * 0.5 : 0;
      const setup = turnsLeft * ((stats.strength ?? 0) * 2.1 + (stats.dexterity ?? 0) * 0.9 +
        (stats.thorns ?? 0) * 0.85 + (stats.metallicize ?? 0) * 0.9 +
        (card.effects.some(effect => effect.type === 'retain-block') ? 2 : 0));
      const score = (kills === foes.length ? 500 : kills * 5) + damage + setup + surplus +
        Math.min(threatened, preview.blockGain + prevented + (stats.metallicize ?? 0)) * defense +
        preview.energyGain * 7 + preview.draw * 1.8 + preview.heal - (stats.frail ?? 0) * 2 - card.cost * 2.2;
      if (score > best.score) best = { score, action: drop(instance.id, targetId) };
    }
  }
  return best.action;
}

// Draft toward a lean deck with both upfront damage and scaling; don't assume
// every card offered is better than drawing one of the cards already acquired.
const ratings = {
  'strike': 0, 'defend': 1, 'breaching-blow': 5,
  'bellows-stance': 10, 'backlash-plate': 9, 'cooling-jacket': 8, 'foundry-apron': 8, 'white-heat': 8,
  'cog-shower': 7, 'seam-splitter': 7, 'kiln-tap': 7, 'pour-the-crucible': 7, 'slag-sweep': 6,
  'brass-buckler': 5, 'sparks-in-hand': 5,
  'emerald-bloom': 10, 'clear-reflux': 9, 'reed-prick': 8, 'mire-mist': 8, 'prism-lattice': 8,
  'silt-snag': 7, 'quick-strain': 7, 'bog-flare': 7, 'opal-shell': 7, 'vial-burst': 6,
  'brittle-edge': 6, 'mirror-veil': 6,
  'spare-orbit': 10, 'sun-furnace': 9, 'halo-of-spines': 9, 'fixed-star': 8, 'zenith-array': 8,
  'polished-axis': 8, 'star-needle': 8, 'meteor-thread': 8, 'dawn-reserve': 7, 'orbit-guard': 7,
  'comet-sweep': 7, 'light-step': 6,
};
const rating = (deck, id) => ratings[id] - deck.filter(card => card.cardId === id).length * 2;
const quality = card => ratings[card.cardId] + (card.upgraded ? 3 : 0);
const byScore = (list, score) => [...list].sort((a, b) => score(b) - score(a));

function chooseAction(state) {
  const { floor, player, scene, deck } = state;
  const missing = player.maxHp - player.hp;
  const pack = state.registry.find(pack => pack.floor === floor);
  const price = getRemovalPrice(state);
  const upgrades = byScore(deck.filter(card => !card.upgraded), card => ratings[card.cardId]);
  const draft = id => rating(deck, id);
  switch (state.phase) {
    case 'base': return drop('portal', 'portal-f21');
    case 'blessing': {
      const blessingId = { 21: 'warm-anvil', 22: missing >= 12 ? 'clearwater-oath' : 'moss-mantle', 23: 'zenith-vow' }[floor];
      return { type: 'CHOOSE_BLESSING', blessingId };
    }
    case 'map': {
      const reachable = getActionCards(state)[0].legalTargets.map(id => state.graph.nodes.find(node => node.id === id));
      const preferred = ['event', ...(player.gold >= price + 48 ? ['shop', 'treasure'] : ['treasure', 'shop']), 'combat', 'elite'];
      const next = preferred.map(type => reachable.find(node => node.type === type)).find(Boolean) ?? reachable[0];
      assert.ok(next, 'map has a legal exit');
      return { type: 'SELECT_NODE', nodeId: next.id };
    }
    case 'combat': return combatAction(state);
    case 'reward': {
      if (scene.cardIds.length === 0) return simple('SKIP_REWARD');
      const [cardId] = byScore(scene.cardIds, draft);
      return draft(cardId) >= (deck.length < 13 ? 6 : 8) && !(floor === 23 && scene.source === 'boss') ?
        { type: 'TAKE_REWARD', cardId } : simple('SKIP_REWARD');
    }
    case 'event': {
      const event = pack.pools.events.find(event => event.id === state.path.at(-1).contentId);
      const score = choice => choice.effects.some(effect => (effect.type === 'gold' && player.gold + effect.amount < 0) ||
        (effect.type === 'lose-hp' && player.hp - effect.amount < 12) || (effect.type === 'upgrade' && !upgrades.length)) ?
        -Infinity : choice.effects.reduce((total, effect) => total + ({
          gold: effect.amount / 9,
          heal: Math.min(missing, effect.amount) * 0.7,
          'lose-hp': -effect.amount * (player.hp < 45 ? 0.9 : 0.4),
          relic: 10, remove: 1, upgrade: 4,
          card: effect.cardId ? draft(effect.cardId) : 0,
        })[effect.type], 0);
      const [choice] = byScore(event.choices, score);
      assert.ok(Number.isFinite(score(choice)), 'event has an affordable option');
      return { type: 'CHOOSE_EVENT', choiceId: choice.id };
    }
    case 'shop': {
      const [card] = byScore(scene.cards.filter(offer => !offer.purchased && offer.price <= player.gold), offer => draft(offer.id));
      if (card && draft(card.id) >= 8 && !scene.cards.some(offer => offer.purchased)) return { type: 'BUY_CARD', cardId: card.id };
      const [relic] = scene.relics.filter(offer => !offer.purchased && offer.price <= player.gold && !state.relics.includes(offer.id));
      if (relic) return { type: 'BUY_RELIC', relicId: relic.id };
      if (!scene.removed && player.gold >= price && deck.length > 9) {
        const [weakest] = byScore(deck, card => -quality(card));
        return { type: 'REMOVE_CARD', cardInstanceId: weakest.id };
      }
      return simple('LEAVE_SHOP');
    }
    case 'treasure': return simple('OPEN_TREASURE');
    case 'rest': return missing >= 14 || !upgrades.length ? simple('REST') : { type: 'SMITH', cardInstanceId: upgrades[0].id };
    default: assert.fail(`Unrecognized phase ${state.phase}`);
  }
}

function simulate(seed) {
  let state = createRun({ seed });
  let lowHp = 1;
  const actions = [];
  while (!done(state)) {
    if (actions.length >= 1000 || state.combat?.turn > 70) {
      return { softlock: `F${state.floor} ${state.phase} ${state.currentNodeId} on action ${actions.length}` };
    }
    const action = chooseAction(state);
    state = dispatch(state, action);
    actions.push(action);
    lowHp = Math.min(lowHp, state.player.hp / state.player.maxHp);
  }
  return { seed, state, actions, lowHp, receipt: createRunReceipt(state) };
}

test('50 seeded runs finish and the unmodified tower has a nontrivial victory rate', t => {
  const runs = [];
  const crashes = [];
  const softlocks = [];
  const attempts = 50;
  for (let seed = 0; seed < attempts; seed++) {
    try {
      const result = simulate(seed);
      if (result.softlock) softlocks.push(`${seed}: ${result.softlock}`);
      else runs.push(result);
    } catch (error) {
      crashes.push(`${seed}: ${error.stack}`);
    }
  }

  const winners = runs.filter(run => run.receipt.outcome === 'victory');
  const losers = runs.filter(run => run.receipt.outcome === 'defeat');
  const reached = floor => runs.filter(({ receipt }) => receipt.floor >= floor).length;
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const avgHp = mean(winners.map(run => run.receipt.hp));
  const avgBattles = mean(runs.map(run => run.receipt.battlesWon));
  t.diagnostic(`${winners.length}/${attempts} wins (${winners.length * 100 / attempts}%); ` +
    `reach F21/F22/F23/Victory: ${[reached(21), reached(22), reached(23), winners.length].join('/')}; ` +
    `avg winner HP ${avgHp.toFixed(2)}, avg battles won ${avgBattles.toFixed(2)}; ` +
    `crashes ${crashes.length}, softlocks ${softlocks.length}`);
  assert.deepEqual(crashes, []);
  assert.deepEqual(softlocks, []);
  assert.ok(winners.length >= 13 && winners.length <= 42, `win count ${winners.length} outside [13, 42]`);
  assert.ok(mean(winners.map(({ receipt }) => receipt.hp / receipt.maxHp)) < 0.85, 'wins should cost meaningful HP');
  assert.ok(winners.some(run => run.lowHp < 0.60), 'at least one winner should dip below 60% HP');

  for (const { seed, state, receipt } of winners) {
    assert.deepEqual(receipt.clearedFloors, [21, 22, 23]);
    assert.equal(receipt.path.at(-1).contentId, 'celestial-arbiter-fight');
    assert.deepEqual(getActionCards(state).map(({ name, legalTargets }) => [name, legalTargets]), [['Return to Floor 20', ['base']]]);
    const base = dispatch(state, drop('return-to-base', 'base'));
    assert.deepEqual(base, { ...createRun({ seed }), lastReceipt: receipt });
    assert.deepEqual(deserializeState(serializeState(base)), base);
  }

  for (const sample of [winners[0], winners.at(-1), losers[0], losers.at(-1)].filter(Boolean)) {
    const { seed, state, actions, receipt } = sample;
    const snapshot = serializeState(state);
    assert.equal(serializeState(replayRun(seed, actions)), snapshot, `midpoint replay of seed ${seed}`);
    assert.equal(serializeState(replayRun(seed, actions, { expectedSnapshot: snapshot })), snapshot);
    const base = dispatch(state, drop('return-to-base', 'base'));
    assert.equal(serializeState(replayRun(seed, [...actions, drop('return-to-base', 'base')])), serializeState(base));
    assert.deepEqual(base.lastReceipt, receipt);
  }
});
