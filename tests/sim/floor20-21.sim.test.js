import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attackDamage, getEnemyIntent, previewCardPlay, statusAmount } from '../../src/engine/effects.js';
import { createRun, createRunReceipt, dispatch, getActionCards, getActiveModifiers } from '../../src/engine/run.js';
import { deserializeState, replayRun, serializeState } from '../../src/engine/serialize.js';
import { floor21Kiln } from '../../src/worlds/floor21-kiln.js';
import { fixtures } from '../helpers.js';

const registry = fixtures(floor21Kiln);

const preferredCards = [
  'bellows-stance', 'barbed-mail', 'marked-cut', 'kiln-tap', 'iron-skin', 'shield-bash',
  'heavy-hand', 'flash-boiler', 'twin-cut', 'brass-buckler', 'cleave', 'slag-bomb',
];
const quality = id => preferredCards.includes(id) ? preferredCards.length - preferredCards.indexOf(id) : 0;
const drop = (cardInstanceId, targetId) => ({ type: 'PLAY_CARD', cardInstanceId, targetId });

function combatAction(state) {
  const { combat } = state;
  const { player } = combat;
  const foes = combat.enemies.filter(enemy => enemy.hp > 0);
  const incoming = enemy => getEnemyIntent(enemy).effects.reduce((sum, effect) => sum +
    (effect.type === 'attack' ? attackDamage(effect.amount, enemy, player) * (effect.hits ?? 1) : 0), 0);
  let endBlock = statusAmount(player, 'metallicize');
  for (const modifier of getActiveModifiers(state)) {
    endBlock += (modifier.hooks?.onTurnEnd ?? []).reduce((sum, effect) => sum + (effect.type === 'block' ? effect.amount : 0), 0);
  }
  const threatened = Math.max(0, foes.reduce((sum, enemy) => sum + incoming(enemy), 0) - player.block - endBlock);
  let bestScore = 0;
  let action = { type: 'END_TURN' };
  for (const instance of combat.hand) {
    const mode = combat.cards.find(def => def.id === instance.cardId).targetMode;
    const targets = mode === 'single-enemy' ? foes.map(enemy => enemy.id) : [mode === 'self' ? 'player' : null];
    for (const targetId of targets) {
      const p = previewCardPlay(state, instance.id, targetId);
      if (!p.playable) continue;
      const killed = p.targets.filter(result => result.lethal);
      const prevented = killed.reduce((sum, result) => sum + incoming(foes.find(enemy => enemy.id === result.id)), 0);
      const blocked = Math.min(threatened, p.blockGain + prevented);
      const damage = p.targets.reduce((sum, result) => sum + result.hpLoss + result.blocked * 0.15 +
        (result.statusesApplied.vulnerable ?? 0) * 2.1, 0);
      const stats = p.playerStatusesApplied;
      const score = (killed.length === foes.length ? 100 : killed.length * 4) + damage +
        blocked * (player.hp < 24 ? 1.65 : 1.15) + (stats.strength ?? 0) * 6 + (stats.thorns ?? 0) * 4 +
        (stats.metallicize ?? 0) * 3 + p.draw * 1.4 + p.energyGain * 2 + p.heal - p.cost * 1.2;
      if (score > bestScore) {
        bestScore = score;
        action = drop(instance.id, targetId);
      }
    }
  }
  return action;
}

function chooseAction(state, route) {
  const { player, scene } = state;
  switch (state.phase) {
    case 'base': return drop('embark-warrior', 'portal-f21');
    case 'blessing': return drop('warm-anvil', 'altar');
    case 'map': {
      const candidates = getActionCards(state)[0].legalTargets.map(id => state.graph.nodes.find(node => node.id === id));
      assert.ok(candidates.length, 'map has a reachable move');
      const next = candidates.find(node => node.type === (candidates[0].row === 3 ? route : 'event')) ?? candidates[0];
      return next.row % 2 ? drop('advance', next.id) : { type: 'SELECT_NODE', nodeId: next.id };
    }
    case 'combat': return combatAction(state);
    case 'reward': {
      if (scene.cardIds.length === 0) return drop('skip-reward', 'reward');
      const top = [...scene.cardIds].sort((a, b) => quality(b) - quality(a))[0];
      return state.deck.length < 13 || scene.source === 'boss' ? { type: 'TAKE_REWARD', cardId: top } : { type: 'SKIP_REWARD' };
    }
    case 'event': {
      const choices = getActionCards(state).map(card => card.id);
      return drop(choices.includes('warm-up') ? 'warm-up' : player.hp > 50 ? 'hold-clamp' : 'sell-scrap', 'event');
    }
    case 'shop': {
      const best = scene.cards.filter(offer => !offer.purchased && offer.price <= player.gold && quality(offer.id) >= 8)
        .sort((a, b) => quality(b.id) - quality(a.id))[0];
      if (best && !scene.cards.some(offer => offer.purchased)) return drop(`buy-${best.id}`, 'merchant');
      if (player.gold >= 75 && !scene.removed) {
        if (scene.mode === 'browse') return drop('remove', 'pedestal');
        return drop(state.deck.find(card => card.cardId === 'strike' && !card.upgraded).id, 'pedestal');
      }
      return { type: 'LEAVE_SHOP' };
    }
    case 'treasure': return drop('open', 'chest');
    case 'rest': {
      if (player.maxHp - player.hp >= 15) return drop('rest', 'campfire');
      const card = state.deck.find(card => card.cardId === 'breaching-blow' && !card.upgraded) ?? state.deck.find(card => !card.upgraded);
      return { type: 'SMITH', cardInstanceId: card.id };
    }
    default: assert.fail(`Unexpected phase: ${state.phase}`);
  }
}

function simulate(seed, route, roundTrip = false) {
  let state = createRun({ seed, registry });
  const bossIntents = new Set();
  const actions = [];
  for (let step = 0; step < 240 && !['victory', 'defeat'].includes(state.phase); step++) {
    const boss = state.combat?.enemies.find(enemy => enemy.definition.id === 'piston-colossus');
    if (boss) bossIntents.add(getEnemyIntent(boss).name);
    const action = chooseAction(state, route);
    state = dispatch(state, action);
    if (roundTrip && step % 7 === 0) state = deserializeState(serializeState(state));
    actions.push(action);
  }
  assert.ok(['victory', 'defeat'].includes(state.phase), `${seed}/${route} failed to finish in ${actions.length} actions`);
  return { state, actions, bossIntents, receipt: createRunReceipt(state) };
}

test('real F20–F21 Kiln runs are byte-deterministic across all midpoint branches and replay', () => {
  for (const route of ['elite', 'shop', 'treasure']) {
    const seed = `cinder-${route}`;
    const { state, actions, bossIntents, receipt } = simulate(seed, route, true);
    assert.equal(state.phase, 'victory', `${route}: ${JSON.stringify(receipt)}`);
    assert.equal(receipt.schemaVersion, '0.1.0');
    assert.equal(receipt.floor, 21);
    assert.equal(receipt.seed, seed);
    assert.ok(receipt.hp > 0 && receipt.hp <= 80);
    assert.deepEqual(receipt.clearedFloors, [21]);
    assert.deepEqual(receipt.path.filter(step => step.type !== 'combat' || step.floor === 20).map(step => step.type),
      ['portal', 'blessing', 'event', route, ...(route === 'treasure' ? [] : ['event']), 'rest', 'boss']);
    assert.ok(receipt.path.some(step => step.type === 'combat'));
    assert.equal(receipt.path.at(-1).contentId, 'piston-colossus-fight');
    assert.deepEqual([...bossIntents], ['Guard', 'Charge', 'Heavy Slam']);
    const json = serializeState(state);
    assert.deepEqual(simulate(seed, route).actions, actions);
    assert.equal(serializeState(simulate(seed, route).state), json);
    assert.equal(serializeState(replayRun(seed, actions, { registry, expectedSnapshot: json })), json);
    const base = dispatch(state, drop('return-to-base', 'base'));
    assert.equal(base.floor, 20);
    assert.equal(base.phase, 'base');
    assert.deepEqual(base.lastReceipt, receipt);
  }
});

test('24 seeded Kiln runs terminate without a crash or softlock, with wins through each branch', () => {
  const routes = ['elite', 'shop', 'treasure'];
  const winners = new Set();
  for (let seed = 0; seed < 24; seed++) {
    const route = routes[seed % routes.length];
    const { state, receipt } = simulate(seed, route);
    if (state.phase === 'victory') winners.add(route);
    assert.deepEqual(deserializeState(serializeState(state)), state);
    assert.equal(receipt.outcome, state.phase);
  }
  assert.deepEqual(winners, new Set(routes));
});
