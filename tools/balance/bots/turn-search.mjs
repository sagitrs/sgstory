import { endTurn, playCard } from '../../../src/engine/combat.js';
import { resolveCardDefinition, statusAmount as stat } from '../../../src/engine/effects.js';
import { combatPlays, macroAction } from './policy.mjs';

const BEAM_WIDTH = 12;
const MAX_DEPTH = 32; // Backstop for future self-generating cards; ordinary turns exhaust the frontier earlier.
const statuses = actor => Object.keys(actor.statuses).sort().map(key => `${key}:${actor.statuses[key]}`).join(',');
const cardSet = cards => cards.map(card => `${card.cardId}:${+card.upgraded}`).sort().join(',');
const actorsKey = ({ player, enemies }) => `${player.hp}/${player.block}/${+player.retainBlock}/${statuses(player)}|` +
  enemies.map(e => `${e.hp}/${e.block}/${statuses(e)}`).join('|');
const keyOf = (combat, actors = actorsKey(combat)) =>
  `${actors}|${combat.player.energy}|${cardSet(combat.hand)}|${cardSet(combat.exhaustPile)}`;

function poisonValue(hp, stacks, horizon) {
  let damage = 0;
  for (let i = 0; i < horizon && stacks > i; i++) damage += (stacks - i) * 0.79 ** i;
  return Math.min(hp, damage);
}

function playerValue(after, beforeEnd, root, definition, blindIds) {
  const player = after.player;
  const hpLost = root.player.hp - player.hp;
  // endTurn resolves intents, Weak, poison-before-intent, Metal, retaliation,
  // hooks and player poison with engine rules, not hand-estimated damage.
  let value = -(2.05 + 1.6 * (1 - root.player.hp / player.maxHp)) * hpLost;
  value -= Math.max(0, hpLost - 7) * 0.75;

  let remaining = 0;
  const strength = stat(player, 'strength');
  const horizon = Math.min(6, Math.max(1, Math.ceil(after.enemies.reduce((sum, enemy) => sum + enemy.hp, 0) /
    (13 + Math.max(0, strength) * 2))));
  for (const enemy of after.enemies) {
    if (enemy.hp <= 0) continue;
    remaining += enemy.hp;
    const growth = stat(enemy, 'ritual');
    value -= 3 + enemy.hp * (1 + Math.min(0.4, growth * 0.16)) - poisonValue(enemy.hp, stat(enemy, 'poison'), horizon) * 1.12;
    value -= Math.min(horizon, 3) * (stat(enemy, 'strength') * 0.95 + stat(enemy, 'thorns') * 0.85 + growth * 1.2);
    value += Math.min(horizon, 2) * (stat(enemy, 'weak') * 0.8 + stat(enemy, 'vulnerable') * 1.05);
  }
  const time = Math.min(5.2, remaining / (14 + Math.max(0, strength) * 1.5));
  value += time * (1.65 * strength + 0.96 * stat(player, 'dexterity') + 0.95 * stat(player, 'metallicize') +
    1.12 * stat(player, 'thorns') + time * 0.62 * stat(player, 'ritual'));
  value -= 2.2 * stat(player, 'poison') + 1.6 * stat(player, 'vulnerable') + 1.4 * stat(player, 'weak') + 0.9 * stat(player, 'frail');
  if (player.retainBlock) value += 3 + Math.min(20, player.block) * 0.53;
  for (const instance of beforeEnd.hand) {
    if (blindIds?.has(instance.id)) continue;
    const card = definition(instance);
    if (card.flags.retain && !card.flags.ethereal) value += card.cost === 0 ? 1.8 : 1.3;
    if (card.flags.ethereal && card.cost !== null) value -= 0.9;
    if (card.cost === null && !card.flags.ethereal) value -= 0.4;
  }
  for (let i = root.exhaustPile.length; i < beforeEnd.exhaustPile.length; i++) {
    value += definition(beforeEnd.exhaustPile[i]).cost === null ? 0.8 : -0.45 * Math.min(2, time);
  }
  return value;
}

function byResult(a, b) {
  if (a.value !== b.value) return a.value > b.value ? -1 : 1;
  if (!Number.isFinite(a.value)) return b.hp - a.hp || a.turns - b.turns || a.depth - b.depth;
  return a.depth - b.depth;
}

function search(root) {
  const base = new Map(root.cards.map(card => [card.id, card]));
  const handFlags = new Map(root.cards.map(({ id, flags, upgrade, endTurnInHand }) =>
    [id, { id, flags, endTurnInHand, upgrade: upgrade && { flags: upgrade.flags } }]));
  const resolved = new Map();
  const definition = ({ cardId, upgraded }) => {
    const key = `${cardId}:${+upgraded}`;
    if (!resolved.has(key)) resolved.set(key, resolveCardDefinition(base.get(cardId), upgraded));
    return resolved.get(key);
  };

  // Cache identical actor consequences, not whole next-turn states. Until
  // then enemy intents are fixed. Include the ordered hand triggers in the
  // key, since playing a card can change which effects fire before enemies act.
  const endings = new Map();
  const endEffects = [...root.modifiers.flatMap(def => def.hooks?.onTurnEnd ?? []),
    ...root.cards.flatMap(def => def.endTurnInHand ?? [])];
  const changesHand = endEffects.some(effect => effect.type === 'draw' || effect.type === 'add-card');

  function evaluate(node, drawn) {
    const { combat, actors } = node;
    const immediate = combat.phase !== 'player';
    let after = combat;
    if (!immediate) {
      const triggers = combat.hand.map(card => card.cardId).filter(id => handFlags.get(id).endTurnInHand?.length);
      const key = `${actors}|${combat.rng.state}|${triggers.join(',')}`;
      after = changesHand ? null : endings.get(key);
      if (!after) {
        // Avoid cloning the full card catalog unless effects can change the hand.
        const cards = changesHand ? [...handFlags.values()] : [...new Set(combat.hand.map(card => handFlags.get(card.cardId)))];
        const result = endTurn({ ...combat, cards });
        after = { player: result.player, enemies: result.enemies, phase: result.phase };
        if (!changesHand) endings.set(key, after);
      }
    }
    // If ending the turn would kill us, consider an unrevealed draw only as
    // a last resort, not as a guaranteed save. It must leave energy to act.
    const speculativeSave = drawn && !immediate && combat.player.energy > 0;
    const value = after.phase === 'victory' ? Infinity : after.phase === 'defeat' ? (speculativeSave ? -1e6 : -Infinity) :
      playerValue(after, combat, root, definition, drawn) + (drawn ? drawn.size * (1.45 + Math.min(3, combat.player.energy) * 1.55) : 0);
    return { ...node, value, hp: after.player.hp, turns: Number(!immediate), endingAction: !immediate && !drawn };
  }

  const actors = actorsKey(root);
  const start = { combat: root, actors, key: keyOf(root, actors), depth: 0 };
  let best = evaluate(start);
  let frontier = [start];
  const seen = new Set([start.key]);
  for (let depth = 1; frontier.length && depth <= MAX_DEPTH; depth++) {
    const next = [];
    for (const parent of frontier) {
      const { modifiers, summons } = parent.combat;
      const enemies = parent.combat.enemies.map(({ definition, ...enemy }) => enemy);
      const playState = { ...parent.combat, modifiers: [], summons: [], enemies };
      for (const [action, card] of combatPlays(parent.combat, definition, true)) {
        // playCard never reads modifier hooks or intent definitions. Reattach
        // that immutable data after the exact transition, before endTurn.
        const combat = playCard({ ...playState, cards: [base.get(card.id)] }, action.cardInstanceId, action.targetId);
        combat.modifiers = modifiers;
        combat.summons = summons;
        for (let i = 0; i < enemies.length; i++) combat.enemies[i].definition = parent.combat.enemies[i].definition;
        if (combat.phase === 'defeat') continue;
        const actors = actorsKey(combat);
        const key = keyOf(combat, actors);
        const draw = card.effects.some(effect => effect.type === 'draw');
        if (!draw && seen.has(key)) continue;
        if (!draw) seen.add(key);
        const node = { combat, parent, action, actors, key, depth };
        // A draw is an information boundary: don't rank the new identities or
        // expand through them. Execute the prefix, then re-plan on the real hand.
        const visible = draw ? new Set(parent.combat.hand.map(card => card.id)) : null;
        const drawn = draw ? new Set(combat.hand.filter(card => !visible.has(card.id)).map(card => card.id)) : null;
        const evaluated = evaluate(node, drawn?.size ? drawn : null);
        if (byResult(evaluated, best) < 0) best = evaluated;
        if (!drawn?.size && combat.phase === 'player') {
          const energy = combat.player.energy;
          const canContinue = combat.hand.some(instance => {
            const { cost } = definition(instance);
            return cost !== null && cost <= energy;
          });
          if (canContinue) next.push({ ...evaluated, priority: evaluated.value + Math.min(4, energy) * 2.6 });
        }
      }
    }
    if (best.value === Infinity && best.hp === root.player.maxHp && best.turns === 0) break;
    next.sort((a, b) => b.priority - a.priority || byResult(a, b));
    // Continue exploring already queued states after a win: healing before
    // lethal is better, and an immediate win can beat poison at end of turn.
    frontier = next.slice(0, BEAM_WIDTH);
  }

  const plan = best.endingAction ? [{ key: best.key, action: { type: 'END_TURN' } }] : [];
  for (let node = best; node.parent; node = node.parent) plan.push({ key: node.parent.key, action: node.action });
  return plan.reverse();
}

export const TurnSearchBot = {
  id: 'turn-search',
  name: 'Turn Search',
  description: 'Exact-engine within-turn beam search with synergy-aware drafting and routing.',
  heroIds: ['warrior', 'rogue'],
  chooseAction(state, ctx) {
    if (state.phase !== 'combat') {
      if (ctx?.memory) delete ctx.memory.turnPlan;
      return macroAction(state, ctx, state.heroId === 'rogue' ? { search: true, poison: 1.46 } : { search: true, multi: 0.4 });
    }
    const { combat } = state;
    const tag = `${state.floor}/${state.currentNodeId}/${combat.turn}`;
    const cached = ctx?.memory?.turnPlan;
    const plan = cached?.tag === tag && cached.plan[0]?.key === keyOf(combat) ? cached.plan : search(combat);
    const action = plan.shift()?.action ?? { type: 'END_TURN' };
    if (ctx?.memory) ctx.memory.turnPlan = { tag, plan };
    return action;
  },
};
