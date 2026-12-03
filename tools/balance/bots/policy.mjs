import { attackDamage, getEnemyIntent, previewCardPlay, resolveCardDefinition, statusAmount } from '../../../src/engine/effects.js';
import { getRemovalPrice, getRunCardDefinitions } from '../../../src/engine/run.js';
import { getReachableNodeIds } from '../../../src/engine/topology.js';
import { getWorldPack } from '../../../src/worlds/index.js';

// Iteration order is the tie-breaker throughout, including identical copies.
function best(items, score) {
  let winner, value = -Infinity;
  for (const item of items) {
    const next = score(item);
    if (next > value) { winner = item; value = next; }
  }
  return winner;
}

export function* combatPlays(combat, definition, unique = false) {
  const seen = new Set();
  for (const instance of combat.hand) {
    const key = `${instance.cardId}:${+instance.upgraded}`;
    if (unique && seen.has(key)) continue;
    seen.add(key);
    const card = definition(instance);
    if (card.cost === null || card.cost > combat.player.energy) continue;
    const targets = card.targetMode === 'single-enemy' ? combat.enemies.filter(e => e.hp > 0).map(e => e.id) :
      [card.targetMode === 'self' ? 'player' : null];
    for (const targetId of targets) yield [{ type: 'PLAY_CARD', cardInstanceId: instance.id, targetId }, card];
  }
}

function incoming(enemy, player) {
  if (enemy.hp <= statusAmount(enemy, 'poison')) return 0;
  return getEnemyIntent(enemy).effects.reduce((sum, effect) => sum + (effect.type === 'attack' && effect.target !== 'self'
    ? attackDamage(effect.amount, enemy, player) * (effect.hits ?? 1) : 0), 0);
}

export function greedyCombat(combat, profile) {
  const { player, enemies } = combat;
  const threat = enemies.reduce((n, enemy) => n + incoming(enemy, player), 0);
  const exposed = Math.max(0, threat - player.block - statusAmount(player, 'metallicize'));
  const defs = new Map(combat.cards.map(def => [def.id, def]));
  const choices = combatPlays(combat, card => resolveCardDefinition(defs.get(card.cardId), card.upgraded), true);
  // The card transition does not read intents or modifier hooks.
  const preview = { ...combat, modifiers: [], summons: [], enemies: enemies.map(({ definition, ...enemy }) => enemy) };
  const choice = best([...choices, [null, null]], ([action, card]) => {
    if (!action) return 0.2;
    const trace = previewCardPlay({ ...preview, cards: [defs.get(card.id)] }, action.cardInstanceId, action.targetId);
    if (trace.player.lethal) return -Infinity;
    let value = -3.3 * card.cost + trace.heal * 1.6 + trace.draw * (profile.draw ?? 1) + trace.energyGain * 4.4;
    const block = Math.min(exposed, trace.blockGain);
    value += block * (profile.guard ?? 0.94) + (trace.blockGain - block) * (player.retainBlock ? 0.55 : 0.04);
    value -= trace.player.hpLoss * 2.2 + trace.recoil.blocked * 0.6;
    for (const [status, amount] of Object.entries(trace.playerStatusesApplied)) {
      value += amount * (profile[status] ?? statusValue[status] ?? 0) * (profile.novice ? 0.55 : 1);
    }
    for (const target of trace.targets) {
      if (target.id === player.id) continue;
      const enemy = enemies.find(e => e.id === target.id);
      const { poison = 0, vulnerable = 0, weak = 0 } = target.statusesApplied;
      value += target.hpLoss + target.blocked * 0.3;
      if (target.lethal) value += 7 + incoming(enemy, player) * 0.9;
      else {
        const poisonedOut = target.hpAfter <= statusAmount(enemy, 'poison') + poison;
        value += Math.min(target.hpAfter, poison * (1.5 + Math.min(1.5, statusAmount(enemy, 'poison') / 3))) * (profile.poison ?? 1);
        if (poisonedOut && enemy.hp > statusAmount(enemy, 'poison')) value += 6 + incoming(enemy, player);
        value += vulnerable * (profile.vulnerable ?? 0.8) * (player.energy > card.cost ? 1.55 : 0.6);
        value += weak * (profile.weak ?? 1) * Math.min(5, incoming(enemy, player) * 0.24);
      }
    }
    if (!profile.novice) value += Math.max(0, trace.hits - 1) * (profile.multi ?? 0) + (card.cost === 0 ? profile.free ?? 0 : 0);
    // Play ordinary damage cards even through Block rather than stalling on a bad draw.
    return !trace.player.hpLoss && trace.targets.some(target => target.totalDamage > 0) ? Math.max(0.25, value) : value;
  });
  return choice[0] ?? { type: 'END_TURN' };
}

const statusValue = { strength: 3.6, dexterity: 2.8, metallicize: 2.15, thorns: 2.1, ritual: 5.6 };
const rarity = { common: 0, uncommon: 1, rare: 2 };
const handHpLoss = card => (card.endTurnInHand ?? []).reduce((hp, effect) => hp + (effect.type === 'lose-hp' ? effect.amount : 0), 0);

function deckTraits(deck) {
  const traits = { strength: 0, multi: 0, poison: 0, dexterity: 0, block: 0, cheap: 0, expend: 0 };
  for (const card of deck) {
    if (card.cost === 0) traits.cheap++;
    if (card.type === 'power' || card.flags.exhaust) traits.expend++;
    for (const effect of card.effects) {
      if (effect.type === 'attack') traits.multi += (effect.hits ?? 1) - 1;
      if (effect.type === 'block') traits.block++;
      if (effect.type === 'status' && Object.hasOwn(traits, effect.status)) traits[effect.status]++;
      if (effect.type === 'status' && effect.status === 'ritual') traits.strength++;
    }
  }
  return traits;
}

function cardValue(card, traits, profile) {
  if (card.cost === null) return -(12 + 4 * handHpLoss(card));
  let value = -4.6 * card.cost + (card.flags.innate ? profile.innate ?? 1.4 : 0) + (card.flags.retain ? 1.25 : 0) +
    (card.cost === 0 ? profile.free ?? 0 : 0);
  for (const effect of card.effects) {
    const { amount, type, status } = effect;
    const area = (effect.target ?? (type === 'attack' ? card.targetMode : null)) === 'all-enemies' ? 1.6 : 1;
    if (type === 'attack') {
      const hits = effect.hits ?? 1;
      value += area * (0.87 * amount * hits + (hits - 1) * (Math.min(3, traits.strength) + (profile.multi ?? 0)));
    } else if (type === 'block') value += (amount + Math.min(2, traits.dexterity)) * (0.72 + ((profile.guard ?? 1) - 1) * 0.46);
    else if (type === 'draw') value += amount * (2.15 + Math.min(1.8, traits.cheap * 0.32) + (profile.draw ?? 0) * 0.4);
    else if (type === 'energy') value += amount * (5.5 + (profile.free ?? 0));
    else if (type === 'add-card') value += (amount ?? 1) * 1.6;
    else if (type === 'heal') value += 2 * amount;
    else if (type === 'lose-hp') value -= 2 * amount;
    else if (type === 'retain-block') value += 4 + Math.min(4, traits.block * 0.4);
    else if (type === 'status') {
      let weight = (profile[status] ?? statusValue[status] ?? 0);
      if (status === 'strength' || status === 'ritual') weight += Math.min(3, traits.multi * 0.35);
      if (status === 'dexterity') weight += Math.min(2, traits.block * 0.2);
      if (status === 'poison') weight = (profile.poison ?? 1) * (2.05 + Math.min(2, traits.poison * 0.5));
      if (status === 'vulnerable') weight = 2.15 + (profile.vulnerable ?? 0) * 0.45;
      if (status === 'weak') weight = 2.4 + (profile.weak ?? 0) * 0.8;
      value += amount * weight * area;
    }
  }
  return value;
}

function route(state, profile) {
  const { graph, currentNodeId, visitedNodeIds, player, deck } = state;
  const ratio = player.hp / player.maxHp;
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const memo = new Map();
  function value(id) {
    if (memo.has(id)) return memo.get(id);
    const node = nodes.get(id);
    // Expected opportunities minus the survival cost of reaching them. An
    // undersized deck needs some drafts before the first boss.
    const needCards = Math.max(0, 12 - deck.length) * 0.45;
    const draftOpportunity = profile.search ? (ratio > 0.72 ? 2.4 : 0.7) : 0;
    const local = ({ combat: 1 + needCards + draftOpportunity - (1 - ratio) * 5,
      elite: (profile.novice ? -4 : 2.2 + (profile.elite ?? 0) + needCards - (1 - ratio) * 13),
      shop: player.gold >= 75 ? (profile.novice ? 3.2 : 5.2) : 0.4,
      treasure: 4.6, event: 2.75, rest: 3.8, boss: 0 })[node.type] ?? 0;
    const future = graph.edges.filter(edge => edge.from === id).map(edge => value(edge.to));
    const total = local + (future.length ? 0.72 * Math.max(...future) : 0);
    memo.set(id, total);
    return total;
  }
  const nodesAvailable = getReachableNodeIds(graph, currentNodeId, visitedNodeIds);
  const nodeId = best(nodesAvailable, value);
  return nodeId ? { type: 'SELECT_NODE', nodeId } : null;
}

function modifierValue(def, fights, traits) {
  let value = 0;
  for (const [hook, effects] of Object.entries(def.hooks ?? {})) {
    const times = hook === 'onCombatStart' ? fights : fights * 3.4;
    for (const effect of effects) {
      const weights = { attack: 0.8, block: 0.55, heal: 1.7, energy: 3.8, draw: 1.6, 'retain-block': 3 };
      let weight = weights[effect.type] ?? 0;
      if (effect.type === 'status') weight = (statusValue[effect.status] ?? 1.2) +
        (effect.status === 'strength' ? traits.multi * 0.35 : 0);
      value += weight * (effect.amount ?? 1) * times;
    }
  }
  return value;
}

export function macroAction(state, ctx, profile = {}) {
  if (state.phase === 'map') return route(state, profile);
  if (state.phase === 'treasure') return { type: 'OPEN_TREASURE' };
  const { floor, player, scene, deck } = state;
  const pack = getWorldPack(state.registry, floor);
  const defs = ctx?.cardDefinitions ?? new Map(getRunCardDefinitions(state.registry, state.heroId).map(def => [def.id, def]));
  const resolved = deck.map(instance => resolveCardDefinition(defs.get(instance.cardId), instance.upgraded));
  const traits = deckTraits(resolved);
  const missing = player.maxHp - player.hp;
  const healthValue = 0.9 + (1 - player.hp / player.maxHp) * 2.3;
  const reserve = Math.max(0, deck.length - 11 - traits.expend * 0.65);
  const draft = id => {
    const card = defs.get(id);
    const copies = resolved.filter(def => def.id === id).length;
    if (profile.novice) return (rarity[card.rarity] ?? 0) * 6 + cardValue(resolveCardDefinition(card), traits, {}) * 0.45;
    return cardValue(resolveCardDefinition(card), traits, profile) - 3.8 - 0.48 * reserve - copies * 1.8;
  };
  const upgrades = deck.flatMap((instance, i) => {
    const def = defs.get(instance.cardId);
    return !instance.upgraded && def.upgrade ? [{ instance, gain: cardValue(resolveCardDefinition(def, true), traits, profile) -
      cardValue(resolved[i], traits, profile) }] : [];
  });
  const smith = best(upgrades, x => x.gain);
  const relics = pack.pools.relics;
  const row = state.graph.nodes.find(node => node.id === state.currentNodeId)?.row ?? 0;
  const fights = Math.max(1, 3.5 - row * 0.45) + (23 - floor) * 3;
  const relicValue = def => modifierValue(def, fights, traits);
  const effectsValue = effects => {
    let hp = player.hp, gold = player.gold, size = deck.length, score = 0;
    for (const { type, amount, cardId } of effects) {
      if (type === 'lose-hp') {
        hp -= amount;
        if (hp <= 0) return -Infinity;
        score -= amount * healthValue;
      } else if (type === 'heal') {
        const healed = Math.min(player.maxHp - hp, amount);
        hp += healed;
        score += healed * healthValue;
      } else if (type === 'gold') {
        gold += amount;
        if (gold < 0) return -Infinity;
        score += amount * (floor === 23 && row >= 3 ? 0.05 : 0.18);
      } else if (type === 'upgrade') {
        if (!upgrades.length) return -Infinity;
        score += upgrades.reduce((sum, upgrade) => sum + upgrade.gain, 0) / upgrades.length * Math.min(3, fights);
      } else if (type === 'relic') score += relics.reduce((sum, def) => sum + relicValue(def), 0) / relics.length;
      else if (type === 'card') {
        const def = defs.get(cardId);
        score += def.type === 'curse' ? -(4 + handHpLoss(def) * healthValue) * fights : draft(cardId) * 2;
        size++;
      }
      else if (type === 'remove') {
        if (size-- <= 1) return -Infinity;
        score += (reserve - 1) * 0.8;
      }
    }
    return score;
  };

  switch (state.phase) {
    case 'reward': {
      const cardId = best(scene.cardIds, draft);
      return cardId && (profile.novice || draft(cardId) > 0) ? { type: 'TAKE_REWARD', cardId } : { type: 'SKIP_REWARD' };
    }
    case 'rest': {
      const benefit = Math.min(missing, Math.floor(player.maxHp * 0.3)) * healthValue;
      const threshold = profile.novice ? 4 : smith?.gain * Math.min(fights, 4) * 0.9;
      return smith && (scene.mode === 'smith' || benefit < threshold) ?
        { type: 'SMITH', cardInstanceId: smith.instance.id } : { type: 'REST' };
    }
    case 'shop': {
      if (!scene.removed && deck.length > 1 && player.gold >= getRemovalPrice(state)) {
        const curse = best(deck.filter((_, i) => resolved[i].type === 'curse'),
          card => handHpLoss(defs.get(card.cardId)));
        if (curse) return { type: 'REMOVE_CARD', cardInstanceId: curse.id };
      }
      const options = [{ action: { type: 'LEAVE_SHOP' }, score: 0 }];
      for (const offer of scene.cards) {
        if (!offer.purchased && offer.price <= player.gold && scene.mode === 'browse') {
          options.push({ action: { type: 'BUY_CARD', cardId: offer.id }, score: draft(offer.id) * 2 - offer.price * 0.085 });
        }
      }
      for (const offer of scene.relics) {
        if (!offer.purchased && offer.price <= player.gold && scene.mode === 'browse') {
          options.push({ action: { type: 'BUY_RELIC', relicId: offer.id },
            score: relicValue(relics.find(def => def.id === offer.id)) - offer.price * 0.08 });
        }
      }
      if (!profile.novice && !scene.removed && deck.length > 8 && player.gold >= getRemovalPrice(state)) {
        const strikes = deck.filter(card => card.cardId === 'strike' && !card.upgraded);
        if (strikes.length > 1) options.push({ action: { type: 'REMOVE_CARD', cardInstanceId: strikes[0].id },
          score: 5 + Math.min(6, reserve * 1.5) + (strikes.length - 2) - getRemovalPrice(state) * 0.068 });
      }
      return best(options, x => x.score).action;
    }
    case 'blessing': {
      const options = pack.pools.blessings.filter(def => scene.optionIds.includes(def.id));
      const choice = best(options, def => modifierValue(def, def.scope === 'run' ? fights : 3.5, traits) + effectsValue(def.effects ?? []));
      return choice ? { type: 'CHOOSE_BLESSING', blessingId: choice.id } : null;
    }
    case 'event': {
      const contentId = state.graph.nodes.find(node => node.id === state.currentNodeId).contentId;
      const choice = best(pack.pools.events.find(def => def.id === contentId).choices, def => effectsValue(def.effects));
      return choice ? { type: 'CHOOSE_EVENT', choiceId: choice.id } : null;
    }
    default: return null;
  }
}
