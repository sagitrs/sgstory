import { getEnemyIntent } from '../engine/effects.js';
import { previewTowerEndTurn, previewTowerPlay as observePlay, resolveTowerCardDef } from '../engine/tower-combat.js';
import { previewTowerPlay } from '../engine/tower-run.js';
import { COMBAT_PHASES, deepFreeze } from '../engine/types.js';
import { MAX_ERA_INPUTS } from '../worlds/era-rules.js';
import { clampTowerEnergy } from '../worlds/tower-keywords.js';

const { PLAYER, DEFEAT } = COMBAT_PHASES;
const natural = n => Number.isSafeInteger(n) && n >= 0;
const note = (key, params = {}) => ({ key, params });

function unknown(reason, notes = [], play = null) {
  return { risk: { kind: 'unknown', hpLoss: null, min: null, max: null, blocked: null, remainingBlock: null, reason },
    play, end: null, notes: [...notes, note(reason)], exactPath: false };
}

function complete(hp, play, end, notes, blocked = null, remainingBlock = null, exactPath = true) {
  const last = end ?? play;
  const hpLoss = Math.max(0, hp - last.hpAfter);
  if (last.outcome === DEFEAT) notes.push(note('lethal', { hpLoss }));
  return { risk: { kind: 'exact', hpLoss, min: hpLoss, max: hpLoss, blocked, remainingBlock, reason: null },
    play, end, notes, exactPath };
}

// Copy primitives at the callback boundary. The engine mutates both actors again
// before the next hit, and resolves retaliation inside the same callback.
function observation(combat) {
  const contacts = [];
  const previous = new Map();
  const seen = new Set();
  let closed = true;
  function remember(actor) {
    previous.set(actor.id, { hp: actor.hp, block: actor.block });
  }
  for (const actor of [combat.player, ...combat.enemies]) remember(actor);

  function append(kind, sourceId, targetId, raw, hp0, hp1, b0, b1) {
    const hpLoss = hp0 - hp1;
    const blocked = kind === 'block' ? null : b0 - b1;
    if (![hp0, hp1, b0, b1, hpLoss].every(natural) ||
        (kind !== 'block' && (!natural(raw) || !natural(blocked) || blocked > raw ||
          hpLoss !== Math.min(hp0, raw - blocked)))) {
      closed = false;
      return;
    }
    contacts.push({ ordinal: contacts.length, sourceId, targetId, raw, hp0, hp1, b0, b1, blocked, hpLoss, kind });
    previous.set(targetId, { hp: hp1, block: b1 });
  }

  function gain(actor, before) {
    if (actor.block > before) append('block', actor.id, actor.id, null, actor.hp, actor.hp, before, actor.block);
  }

  // Enemy block clears before poison. Only attribute an observed, continuous
  // change at this boundary, never an unexplained final HP difference.
  function enemyStart(enemy) {
    if (seen.has(enemy.id)) return;
    seen.add(enemy.id);
    const before = previous.get(enemy.id);
    const poison = combat.enemies.find(e => e.id === enemy.id)?.statuses.poison ?? 0;
    if (poison && before.hp === enemy.hp + poison && (enemy.statuses.poison ?? 0) === poison - 1) {
      append('poison', null, enemy.id, poison, before.hp, enemy.hp, 0, 0);
    } else if (before.hp !== enemy.hp) closed = false;
    remember(enemy);
  }

  function afterHit(step, { actor, target, modifiedDamage, preBlock, preHP, source }) {
    const thorns = target.statuses.thorns ?? 0;
    if (source.kind === 'enemy' && !thorns) enemyStart(actor);
    append('attack', actor.id, target.id, modifiedDamage, preHP, target.hp, preBlock, target.block);
    if (thorns) {
      const before = previous.get(actor.id);
      const b0 = source.kind === 'enemy' && !seen.has(actor.id) ? 0 : before.block;
      if (actor.id === target.id || actor.hp !== Math.max(0, before.hp - Math.max(0, thorns - b0)) ||
          actor.block !== Math.max(0, b0 - thorns)) closed = false;
      else append('thorns', target.id, actor.id, thorns, before.hp, actor.hp, b0, actor.block);
      seen.add(actor.id);
    }
    remember(actor);
  }
  function verifyEnemies(actors) {
    for (const actor of actors) {
      const before = previous.get(actor.id);
      if (before && before.hp !== actor.hp) closed = false;
    }
  }
  return { contacts, append, gain, enemyStart, afterHit, verifyEnemies, get closed() { return closed; } };
}

function uncertainEffects(combat, effects = []) {
  return effects.some(effect => effect.random || effect.target?.startsWith('random') ||
    !['attack', 'block', 'heal', 'status', 'energy', 'draw', 'lose-hp', 'retain-block', 'add-card', 'summon'].includes(effect.type) ||
    (effect.type === 'summon' && combat.summons.find(e => e.id === effect.enemyId)?.randomStart));
}

function uncertainEnd(fight) {
  const { combat, sidecar } = fight;
  return combat.enemies.some(e => e.hp > 0 && e.id !== sidecar.stunTarget &&
    uncertainEffects(combat, getEnemyIntent(e).effects)) ||
    combat.modifiers.some(m => uncertainEffects(combat, m.hooks?.onTurnEnd) || uncertainEffects(combat, m.hooks?.onTurnStart)) ||
    combat.hand.some(c => !c.cardId || uncertainEffects(combat, resolveTowerCardDef(fight, c).endTurnInHand));
}

function finish(fight, hp, play, notes, playClosed, inputCount) {
  if (uncertainEnd(fight)) return unknown('hidden-effect', notes, play);
  const { combat } = fight;
  const { player } = combat;
  const observed = observation(combat);
  let boundary = null;
  let masked = false;
  const enemies = [];
  const trace = previewTowerEndTurn(fight, {
    handEnd(step, instance) { if (!instance.cardId) masked = true; },
    afterHit: observed.afterHit,
    turnDraw(step) { observed.verifyEnemies(step.fight.combat.enemies); },
    afterIntent(step, enemy) {
      observed.enemyStart(enemy);
      if (getEnemyIntent(enemy).effects.every(e => e.type === 'block')) observed.gain(enemy, 0);
    },
    afterEnemyAction(step, enemy) {
      observed.enemyStart(enemy);
      const p = step.fight.combat.player;
      boundary = { block: p.block, hp: p.hp, poison: p.statuses.poison ?? 0, count: observed.contacts.length };
      enemies.push({ id: enemy.id, hp: enemy.hp, block: enemy.block, strength: enemy.statuses.strength ?? 0,
        rite: enemy.statuses['morning-rite'] ?? 0 });
    },
  });
  if (masked) return unknown('hidden-effect', notes, play);
  const { outcome, hpAfter, blockAfter, energized, overload, nextTurnEnergy, offsetBlock, doubtWeak } = trace;
  if (!trace.playable || !Object.values(COMBAT_PHASES).includes(outcome) ||
      !natural(hpAfter) || hpAfter > player.maxHp) return unknown('unavailable', notes, play);
  if (outcome === PLAYER && inputCount >= MAX_ERA_INPUTS) return unknown('limit', notes, play);

  const { contacts } = observed;
  // A poison kill skips both enemy callbacks. With a single living enemy
  // and no earlier automatic effects, victory proves the entire transition.
  const living = combat.enemies.filter(e => e.hp > 0);
  const [last] = living;
  if (outcome === COMBAT_PHASES.VICTORY && living.length === 1 && !contacts.length &&
      last.statuses.poison >= last.hp && !combat.modifiers.some(m => m.hooks?.onTurnEnd?.length) &&
      !combat.hand.some(c => resolveTowerCardDef(fight, c).endTurnInHand?.length)) {
    observed.append('poison', null, last.id, last.statuses.poison, last.hp, 0, 0, 0);
  }
  // No draw callback runs on victory. A skipped death in a group fight
  // cannot be assigned a cause from the final outcome alone.
  const deathsClosed = outcome !== COMBAT_PHASES.VICTORY ||
    living.every(enemy => contacts.some(c => c.targetId === enemy.id && c.hp1 === 0));
  const hits = contacts.filter(c => c.kind === 'attack' && c.targetId === player.id && c.sourceId !== player.id);
  const blocked = hits.length ? hits.reduce((sum, hit) => sum + hit.blocked, 0) : null;
  // A dead attacker may skip afterEnemyAction. Never substitute next turn's
  // blockAfter (which may already include an energy-offset relic).
  const atBoundary = boundary && boundary.count === contacts.length;
  const remainingBlock = blocked != null && observed.closed && atBoundary && outcome === PLAYER
    ? boundary.block : null;
  if (atBoundary && boundary.poison && Math.max(0, boundary.hp - boundary.poison) === hpAfter &&
      !combat.modifiers.some(m => m.hooks?.onTurnStart?.length)) {
    const block = player.retainBlock ? boundary.block : 0;
    observed.append('poison', null, player.id, boundary.poison, boundary.hp, hpAfter, block, block);
  }
  const base = player.maxEnergy;
  const energy = outcome === PLAYER ? { base, energized, overload, budget: clampTowerEnergy(base, energized, overload) } : null;
  const facts = { blockAfter, enemies, energy, nextTurnEnergy, offsetBlock, doubtWeak };
  const end = { outcome, hpAfter, contacts, facts };
  const losses = contacts.reduce((n, c) => n + (c.targetId === player.id ? c.hpLoss : 0), 0);
  return complete(hp, play, end, notes, blocked, remainingBlock,
    playClosed && deathsClosed && observed.closed && player.hp - losses === hpAfter);
}

function calculate(fight, hooks, candidate) {
  const tower = candidate?.tower;
  if (candidate != null && (!tower || tower.activeLeg?.scene !== fight)) return unknown('candidate-unsupported');
  const { player, phase } = fight?.combat ?? {};
  if (fight?.kind !== 'fight' || phase !== PLAYER || !natural(player?.hp) || !player.hp ||
      !natural(player.maxHp) || player.hp > player.maxHp || !natural(player.energy) ||
      !Array.isArray(fight.inputs)) return unknown('not-player');
  const count = fight.inputs.length;
  if (count >= MAX_ERA_INPUTS) return unknown('limit');
  const notes = [];
  let play = null;
  try {
    if (hooks != null) {
      // Preserve E1's host callback order and failure classification. Arc has
      // no live end adapter against which custom results can be verified.
      previewTowerEndTurn(fight, hooks);
      return unknown('uncertain');
    }
    if (!candidate) return finish(fight, player.hp, null, notes, true, count + 1);

    const { cardInstanceId: id, targetId = null } = candidate;
    const { combat } = fight;
    const instance = combat.hand.find(c => c.id === id);
    if (!instance) return unknown('unavailable');
    const card = resolveTowerCardDef(fight, instance);
    if (uncertainEffects(combat, card.effects)) return unknown('hidden-effect');
    const quote = previewTowerPlay(tower, id, targetId);
    const { targetMode, legalTargets, hpCostBreakdown, cost, mode, draw, blockGain, heal } = quote;
    if (targetMode === 'single-enemy' && targetId == null && legalTargets.length) return unknown('target-required');
    if (targetMode === 'self' && targetId !== 'player') return unknown('unavailable');
    if (['all-enemies', 'none'].includes(targetMode) && targetId != null) return unknown('unavailable');
    const { bloodHp, selfHp, painHp, blockedByLethal } = hpCostBreakdown;
    const paid = bloodHp + selfHp + painHp;
    if (paid) notes.push(note('hp-payment', { bloodHp, selfHp, painHp, paid }));
    if (blockedByLethal) notes.push(note('lethal-cost', { paid }));
    if (!quote.playable) return unknown('unavailable', notes);

    const observed = observation(combat);
    if (paid) observed.append('cost', player.id, player.id, paid, player.hp, player.hp - paid, player.block, player.block);
    let after;
    const shadow = observePlay(fight, id, targetId, tower.activeLeg.combatItems, {
      afterHit: observed.afterHit,
      finishPlayPreview(trace, working) { after = working; },
    });
    const refit = fight.origin?.opening?.refitId === id && !fight.tower.refitUsed;
    // Both traces use the same serializer/order. Compare the whole public
    // quote, including recoil, statuses, mastery, draw and cost breakdown.
    if (refit || JSON.stringify(quote) !== JSON.stringify(shadow)) {
      const amount = blockGain - shadow.blockGain;
      if (refit && amount > 0) notes.push(note('refit', { amount }));
      else notes.push(note('block-gain', { amount: blockGain }));
      return unknown('hook-mismatch', notes);
    }

    const { phase: outcome, player: next } = after.combat;
    if (blockGain && !quote.recoil.blocked && !quote.recoil.hpLoss && !quote.hits)
      observed.gain(next, player.block);
    const facts = { cost, mode, paid, draw, blockGain, blockAfter: next.block, heal };
    play = { outcome, hpAfter: next.hp, contacts: observed.contacts, facts };
    observed.verifyEnemies(after.combat.enemies);
    const closed = observed.closed && player.hp - paid - quote.recoil.hpLoss + heal === next.hp;
    if (outcome !== PLAYER) return complete(player.hp, play, null, notes, null, null, closed);
    if (count + 1 >= MAX_ERA_INPUTS) return unknown('limit', notes, play);
    if (draw || after.combat.hand.some(c => !c.cardId)) return unknown('hidden-effect', notes, play);
    return finish(after, player.hp, play, notes, closed, count + 2);
  } catch {
    return unknown('unavailable', notes, play);
  }
}

// Immutable Arc projections are render contexts. Mutable fixtures and custom
// hooks bypass the cache. Nothing in a cached value references a working fight.
const current = new WeakMap();
const selections = new WeakMap();
function branch(fight, hooks, candidate) {
  const run = () => deepFreeze(calculate(fight, hooks, candidate));
  if (!fight || typeof fight !== 'object' || !Object.isFrozen(fight) || hooks != null) return run();
  if (candidate == null) {
    if (!current.has(fight)) current.set(fight, run());
    return current.get(fight);
  }
  const { tower, cardInstanceId, targetId } = candidate;
  if (!tower || !Object.isFrozen(tower) || !Object.isFrozen(tower.activeLeg) || tower.activeLeg?.scene !== fight ||
      typeof cardInstanceId !== 'string' || (targetId != null && typeof targetId !== 'string')) return run();
  if (!selections.has(tower)) selections.set(tower, new Map());
  const cache = selections.get(tower);
  const key = JSON.stringify([tower.revision, fight.combat?.turn, cardInstanceId, targetId]);
  if (!cache.has(key)) cache.set(key, run());
  return cache.get(key);
}

export function endRisk({ fight, hooks, candidate = null }) {
  return branch(fight, hooks, candidate).risk;
}

export function storyForecast({ tower, candidate = null }) {
  const fight = tower?.activeLeg?.scene;
  const currentBranch = branch(fight, null, null);
  const selected = candidate == null ? currentBranch : branch(fight, null, { ...candidate, tower });
  const { play, end, notes, exactPath } = selected;
  return { now: currentBranch.risk, proposed: candidate == null ? null : selected.risk, play, end, notes, exactPath };
}
