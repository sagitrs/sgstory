import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attackDamage, getEnemyIntent, getCardDefinition, previewCardPlay, statusAmount } from '../../src/engine/effects.js';
import { createRun, createRunReceipt, dispatch, getActionCards, getActiveModifiers, getRemovalPrice, getRunCardDefinitions } from '../../src/engine/run.js';
import { deserializeState, replayRun, serializeState } from '../../src/engine/serialize.js';

const drop = (cardInstanceId, targetId) => ({ type: 'PLAY_CARD', cardInstanceId, targetId });
const simple = type => ({ type });
const done = state => ['victory', 'defeat'].includes(state.phase);

function combatAction(state) {
  const { combat } = state;
  const rogue = state.heroId === 'rogue';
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
        const poisoned = Math.min(Math.max(0, before - existingPoison), (stats.poison ?? 0) * (rogue ? Math.min(3, turnsLeft) : 2.1));
        damage += result.hpLoss + poisoned + result.blocked * 0.35 + (after ? (stats.vulnerable ?? 0) * 2.2 : 0);
        if (after === 0 && existingPoison < foe.hp) {
          kills++;
          prevented += incoming(foe);
        } else if (after) {
          prevented += incoming(foe) - incoming(foe, stats.weak ?? 0);
          if (rogue) damage += Math.max(0, (stats.weak ?? 0) - 1) * 1.35;
        }
      }
      const stats = preview.playerStatusesApplied;
      const surplus = player.retainBlock ? Math.max(0, preview.blockGain - threatened) * 0.5 : 0;
      const setup = turnsLeft * ((stats.strength ?? 0) * 2.1 + (stats.ritual ?? 0) * (turnsLeft - 1) + (stats.dexterity ?? 0) * (rogue ? 1.45 : 0.9) +
        (stats.thorns ?? 0) * 0.85 + (stats.metallicize ?? 0) * 0.9 +
        (card.effects.some(effect => effect.type === 'retain-block') ? 2 : 0));
      const score = (kills === foes.length ? 500 : kills * 5) + damage + setup + surplus +
        Math.min(threatened, preview.blockGain + prevented + (stats.metallicize ?? 0)) * defense +
        preview.energyGain * 7 + preview.draw * (rogue && player.energy > card.cost ? 2.3 : 1.8) + preview.heal - (stats.frail ?? 0) * 2 - card.cost * 2.2;
      if (score > best.score) best = { score, action: drop(instance.id, targetId) };
    }
  }
  return best.action;
}

// Base ratings value standalone World tech and efficient Class cards. Reweight
// around the current deck rather than treating any lane as a forced build.
const ratings = {
  'kiln-brand': 7, 'mirror-prism': 9, 'star-oath': 10, 'iron-shackle': -12, 'greed-debt': -15,
  strike: 0, defend: 1, 'breaching-blow': 5,
  grit: 7, 'twin-cut': 8, cleave: 7, 'war-drum': 8, 'blade-flurry': 8,
  opening: 6, 'marked-cut': 8, riposte: 8, 'heavy-hand': 8, 'sundering-arc': 7, focus: 4, 'second-wind': 8,
  brace: 6, 'hold-fast': 7, 'shield-bash': 9, 'iron-skin': 8, 'barbed-mail': 8, 'shield-wall': 7,
  neutralize: 6, 'smoke-step': 6,
  'venom-blade': 8, 'deadly-flask': 7, 'bouncing-venom': 6, 'viper-strike': 8, 'noxious-cloud': 7, 'plague-catalyst': 8,
  'quick-shiv': 7, 'fan-of-knives': 8, 'blade-dance': 8, 'dagger-flurry': 8, acrobatics: 5, backstab: 8,
  footwork: 8, 'blur-step': 6, 'leg-sweep': 7, caltrops: 7, 'shadow-cloak': 8, 'evasive-roll': 8,
  'steam-vent': 6, 'brass-buckler': 6, 'kiln-tap': 8, 'slag-bomb': 7,
  'forge-tonic': 7, 'brass-brace': 7, 'flash-boiler': 9, 'bellows-stance': 9,
  'glass-darts': 8, 'opal-shell': 8, 'dew-draught': 7, 'mirror-veil': 7,
  'clear-reflux': 7, 'prism-lattice': 8, 'venom-flask': 9, 'quick-strain': 7,
  'dawn-reserve': 7, 'orbit-guard': 7, 'meteor-ray': 7, 'comet-pulse': 8,
  'fixed-star': 8, 'zenith-array': 8, 'first-spark': 8, 'sun-furnace': 9,
};
const byScore = (list, score) => [...list].sort((a, b) => score(b) - score(a));

function tags(card) {
  const effect = (...statuses) => card.effects.some(effect => statuses.includes(effect.status));
  return {
    scaling: effect('strength', 'ritual'),
    multiHit: card.effects.some(effect => (effect.hits ?? 0) > 1),
    vulnerable: effect('vulnerable'),
    burst: card.effects.some(effect => effect.type === 'attack' && effect.amount * (effect.hits ?? 1) >= 15),
    guard: card.effects.some(effect => effect.type === 'block') || effect('metallicize', 'dexterity', 'weak'),
    attrition: effect('thorns', 'poison', 'ritual'),
    poison: effect('poison'),
    weak: effect('weak'),
    dexterity: effect('dexterity'),
    tempo: card.effects.some(effect => effect.type === 'draw') || card.cost === 0,
  };
}

function draftRating(state) {
  const defs = new Map(getRunCardDefinitions(state.registry, state.heroId).map(def => [def.id, def]));
  const deck = state.deck.filter(card => defs.get(card.cardId).pool !== 'starter').map(card => tags(defs.get(card.cardId)));
  const count = tag => deck.filter(card => card[tag]).length;
  return id => {
    assert.ok(Object.hasOwn(ratings, id), `missing draft rating for ${id}`);
    const { scaling, multiHit, vulnerable, burst, guard, attrition, poison, weak, dexterity, tempo } = tags(defs.get(id));
    const classSynergy = state.heroId === 'rogue' ?
      (poison ? count('poison') / 2 + count('guard') / 2 : 0) + (guard ? count('dexterity') : 0) +
      (weak ? count('attrition') / 2 : 0) + (tempo ? count('tempo') / 2 : 0) : 0;
    const synergy = classSynergy + (scaling ? count('multiHit') : 0) + (multiHit ? count('scaling') : 0) +
      (vulnerable ? count('burst') : 0) + (burst ? count('vulnerable') : 0) +
      (attrition ? count('guard') / 2 : 0) + (guard ? count('attrition') : 0);
    return ratings[id] + Math.min(2, synergy * 0.6) - state.deck.filter(card => card.cardId === id).length * 2.5;
  };
}
const quality = card => ratings[card.cardId] + (card.upgraded ? 3 : 0);

function chooseAction(state) {
  const { floor, player, scene, deck } = state;
  const missing = player.maxHp - player.hp;
  const pack = state.registry.find(pack => pack.floor === floor);
  const price = getRemovalPrice(state);
  const upgrades = ['rest', 'event'].includes(state.phase) ? (() => {
    const defs = getRunCardDefinitions(state.registry, state.heroId);
    return byScore(deck.filter(card => !card.upgraded && defs.find(def => def.id === card.cardId)?.upgrade),
      card => ratings[card.cardId]);
  })() : [];
  const draft = ['reward', 'shop', 'event'].includes(state.phase) ? draftRating(state) : null;
  switch (state.phase) {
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

function simulate(seed, heroId) {
  const embark = drop(`embark-${heroId}`, 'portal-f21');
  let state = dispatch(createRun({ seed }), embark);
  let lowHp = 1;
  const actions = [embark];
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

for (const [heroId, name] of [['warrior', 'Warrior'], ['rogue', 'Rogue']]) test(`${name}: 50 seeded runs finish with a nontrivial victory rate`, t => {
  const runs = [];
  const crashes = [];
  const softlocks = [];
  const attempts = 50;
  for (let seed = 0; seed < attempts; seed++) {
    try {
      const result = simulate(seed, heroId);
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
  t.diagnostic(`${name}: ${winners.length}/${attempts} wins (${winners.length * 100 / attempts}%); ` +
    `reach F21/F22/F23/Victory: ${[reached(21), reached(22), reached(23), winners.length].join('/')}; ` +
    `avg winner HP ${avgHp.toFixed(2)}, avg battles won ${avgBattles.toFixed(2)}; ` +
    `avg lowest winner HP ${(100 * mean(winners.map(run => run.lowHp))).toFixed(2)}%; ` +
    `crashes ${crashes.length}, softlocks ${softlocks.length}`);
  assert.deepEqual(crashes, []);
  assert.deepEqual(softlocks, []);
  assert.ok(winners.length >= 13 && winners.length <= 42, `win count ${winners.length} outside [13, 42]`);
  assert.ok(mean(winners.map(({ receipt }) => receipt.hp / receipt.maxHp)) < 0.85, 'wins should cost meaningful HP');
  assert.ok(winners.some(run => run.lowHp < 0.60), 'at least one winner should dip below 60% HP');

  for (const { seed, state, receipt } of runs) {
    assert.equal(receipt.heroId, heroId);
    if (receipt.outcome === 'victory') {
      assert.deepEqual(receipt.clearedFloors, [21, 22, 23]);
      assert.equal(receipt.path.at(-1).contentId, 'celestial-arbiter-fight');
    }
    assert.deepEqual(getActionCards(state).map(({ name, legalTargets }) => [name, legalTargets]), [['Return to Floor 20', ['base']]]);
    const base = dispatch(state, drop('return-to-base', 'base'));
    assert.deepEqual(base, { ...createRun({ seed, heroId }), lastReceipt: receipt });
    assert.deepEqual(deserializeState(serializeState(base)), base);
  }

  for (const { seed, state, actions } of runs) {
    assert.equal(serializeState(replayRun(seed, actions)), serializeState(state), `midpoint replay of seed ${seed}`);
  }
  for (const sample of [winners[0], winners.at(-1), losers[0], losers.at(-1)].filter(Boolean)) {
    const { seed, state, actions, receipt } = sample;
    const snapshot = serializeState(state);
    assert.equal(serializeState(replayRun(seed, actions, { expectedSnapshot: snapshot })), snapshot);
    const base = dispatch(state, drop('return-to-base', 'base'));
    assert.equal(serializeState(replayRun(seed, [...actions, drop('return-to-base', 'base')])), serializeState(base));
    assert.deepEqual(base.lastReceipt, receipt);
  }
});
