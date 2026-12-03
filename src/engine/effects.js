import { restoreRng } from './rng.js';
import { COMBAT_PHASES, TIMED_DEBUFFS } from './types.js';

export const statusAmount = (actor, status) => actor.statuses[status] ?? 0;
export const attackDamage = (base, attacker, target) => Math.max(0, Math.floor(
  (base + statusAmount(attacker, 'strength')) *
  (statusAmount(attacker, 'weak') > 0 ? 0.75 : 1) *
  (statusAmount(target, 'vulnerable') > 0 ? 1.5 : 1),
));
export const cardBlock = (base, actor) => Math.max(0, Math.floor(
  (base + statusAmount(actor, 'dexterity')) * (statusAmount(actor, 'frail') > 0 ? 0.75 : 1),
));

export function resolveCardDefinition(def, requestUpgrade = false) {
  const { upgrade, ...base } = def;
  const upgraded = Boolean(requestUpgrade && upgrade);
  return {
    ...base,
    ...(upgraded ? upgrade : undefined),
    name: upgraded ? `${base.name}+` : base.name,
    flags: { ...base.flags, ...(upgraded ? upgrade?.flags : undefined), upgraded },
  };
}

export function getCardDefinition(combat, instance) {
  return resolveCardDefinition(combat.cards.find(def => def.id === instance.cardId), instance.upgraded);
}

// Internal effect operations mutate only the transition's working copy.
export function applyDamage(actor, amount, { ignoreBlock = false } = {}) {
  const blocked = ignoreBlock ? 0 : Math.min(actor.block, amount);
  const hpLoss = Math.min(actor.hp, amount - blocked);
  actor.block -= blocked;
  actor.hp -= hpLoss;
  return { blocked, hpLoss };
}

export function checkCombatOutcome(combat) {
  if (combat.player.hp <= 0) combat.phase = COMBAT_PHASES.DEFEAT;
  else if (!combat.enemies.some(enemy => enemy.hp > 0)) combat.phase = COMBAT_PHASES.VICTORY;
  return combat.phase !== COMBAT_PHASES.PLAYER;
}

function changeStatus(actor, status, amount) {
  const value = statusAmount(actor, status) + amount;
  if (value === 0) delete actor.statuses[status];
  else actor.statuses[status] = value;
}

export function tickPoison(combat, actor, record) {
  const poison = statusAmount(actor, 'poison');
  if (poison > 0) {
    const before = actor.hp;
    applyDamage(actor, poison, { ignoreBlock: true });
    if (record && actor === combat.player && actor.hp === 0) {
      record({ operation: 'lose-hp', before, after: 0, cause: 'poison' });
    }
    changeStatus(actor, 'poison', -1);
  }
  checkCombatOutcome(combat);
}

export function tickEndOfTurnPowers(actor) {
  actor.block += statusAmount(actor, 'metallicize');
  const ritual = statusAmount(actor, 'ritual');
  if (ritual > 0) changeStatus(actor, 'strength', ritual);
}

export function decayTimedDebuffs(actor) {
  for (const status of TIMED_DEBUFFS) {
    if (statusAmount(actor, status) > 0) changeStatus(actor, status, -1);
  }
}

function putInHand(combat, instance) {
  if (combat.hand.length >= combat.player.maxHandSize) {
    combat.discardPile.push(instance);
    return false;
  }
  combat.hand.push(instance);
  return true;
}

export function drawCards(combat, rng, amount) {
  let drawn = 0;
  for (let i = 0; i < amount; i++) {
    if (!combat.drawPile.length) {
      if (!combat.discardPile.length) break;
      combat.drawPile = rng.shuffle(combat.discardPile);
      combat.discardPile = [];
    }
    // Index 0 is the top, including for innate cards.
    if (putInHand(combat, combat.drawPile.shift())) drawn++;
  }
  return drawn;
}

export function createEnemy(combat, definition, rng) {
  return {
    id: `enemy-${combat.nextEnemyId++}`,
    definition: structuredClone(definition),
    hp: definition.maxHp,
    maxHp: definition.maxHp,
    block: 0,
    statuses: { ...definition.statuses },
    intentIndex: definition.randomStart ? rng.nextInt(0, definition.intents.length - 1) : 0,
  };
}

export function getEnemyIntent(enemy) {
  return enemy.definition.intents[enemy.intentIndex];
}

function effectTargets(combat, actor, selected, target) {
  if (target === 'self') return [actor];
  if (target === 'target') return selected;
  return actor === combat.player ? combat.enemies : [combat.player];
}

function addCard(combat, effect, trace, record, source) {
  for (let i = 0; i < (effect.amount ?? 1); i++) {
    const instance = { id: `temp-${combat.nextTempId++}`, cardId: effect.cardId, upgraded: false };
    const pile = effect.pile === 'hand' && !putInHand(combat, instance) ? 'discardPile' : effect.pile;
    if (effect.pile !== 'hand') combat[pile].push(instance);
    if (record && source && source.kind !== 'card') record({ operation: 'inject', source, pile,
      cardId: instance.cardId, cardInstanceId: instance.id, upgraded: instance.upgraded });
    if (trace) {
      const added = (trace.cardsAdded ??= []).find(entry => entry.cardId === effect.cardId && entry.pile === pile);
      if (added) added.amount++;
      else trace.cardsAdded.push({ cardId: effect.cardId, pile, amount: 1 });
    }
  }
}

const isAutomatic = source => source && ['relic', 'blessing', 'hand'].includes(source.kind);

function recordDamage(combat, actor, before, record, source, cause) {
  if (!record || before === actor.hp) return;
  if (actor === combat.player) {
    // Ordinary attacks are not a battle log; retain them only as a fatal cause.
    if (actor.hp === 0 || isAutomatic(source)) record({ operation: 'lose-hp', source, before, after: actor.hp, ...(cause && { cause }) });
  } else if (isAutomatic(source)) {
    record({ operation: 'enemy-hp', source, targetId: actor.id, before, after: actor.hp });
  }
}

function resolveAttack(combat, actor, targets, effect, trace, record, source) {
  for (let i = 0; i < (effect.hits ?? 1); i++) {
    for (const target of targets) {
      if (target.hp <= 0) continue;
      const damage = attackDamage(effect.amount, actor, target);
      const before = target.hp;
      const { blocked, hpLoss } = applyDamage(target, damage);
      recordDamage(combat, target, before, record, source);
      // A blocked hit still triggers Thorns. Resolve both sides of a hit before
      // checking terminal state (player death takes priority on a double KO).
      const thorns = statusAmount(target, 'thorns');
      if (thorns > 0) {
        const before = actor.hp;
        const recoil = applyDamage(actor, thorns);
        recordDamage(combat, actor, before, record,
          record && target.definition ? { kind: 'enemy', id: target.definition.id, enemyInstanceId: target.id } : source, 'thorns');
        if (trace && actor === combat.player) {
          const total = trace.recoil ??= { blocked: 0, hpLoss: 0 };
          total.blocked += recoil.blocked;
          total.hpLoss += recoil.hpLoss;
        }
      }
      const result = trace?.targets.find(entry => entry.id === target.id);
      if (result) {
        if (!result.hits) result.damagePerHit = damage;
        result.hits++;
        result.totalDamage += damage;
        result.blocked += blocked;
        result.hpLoss += hpLoss;
        result.lethal = target.hp === 0;
      }
      if (checkCombatOutcome(combat) || actor.hp === 0) return;
    }
    if (!targets.some(target => target.hp > 0)) break;
  }
}

export function applyEffects(combat, rng, effects, {
  actor = combat.player, selected = [], fromCard = false, trace, record, source,
} = {}) {
  const automatic = record && isAutomatic(source);
  for (const effect of effects) {
    if (combat.phase !== COMBAT_PHASES.PLAYER || actor.hp === 0) return;
    const { type, amount } = effect;
    switch (type) {
      case 'attack':
        resolveAttack(combat, actor, effectTargets(combat, actor, selected, effect.target ?? 'target'), effect, trace, record, source);
        break;
      case 'status':
        for (const target of effectTargets(combat, actor, selected, effect.target ?? 'self')) {
          if (target.hp <= 0) continue;
          const before = statusAmount(target, effect.status);
          changeStatus(target, effect.status, amount);
          if (automatic) record({ operation: type, source, status: effect.status, targetId: target.id,
            before, after: statusAmount(target, effect.status) });
          const applied = target === combat.player ? trace?.playerStatusesApplied :
            trace?.targets.find(result => result.id === target.id)?.statusesApplied;
          if (applied) applied[effect.status] = (applied[effect.status] ?? 0) + amount;
        }
        break;
      case 'block': {
        const gain = fromCard ? cardBlock(amount, actor) : amount;
        const before = actor.block;
        actor.block += gain;
        if (automatic) record({ operation: type, source, before, after: actor.block });
        if (trace) trace.blockGain += gain;
        break;
      }
      case 'lose-hp': {
        const before = actor.hp;
        applyDamage(actor, amount, { ignoreBlock: true });
        recordDamage(combat, actor, before, record, source);
        break;
      }
      case 'heal': {
        const heal = Math.min(amount, actor.maxHp - actor.hp);
        const before = actor.hp;
        actor.hp += heal;
        if (automatic) record({ operation: type, source, before, after: actor.hp });
        if (trace) trace.heal += heal;
        break;
      }
      case 'energy': {
        const before = actor.energy;
        actor.energy += amount;
        if (automatic) record({ operation: type, source, before, after: actor.energy });
        if (trace) trace.energyGain += amount;
        break;
      }
      case 'draw': {
        const drawn = drawCards(combat, rng, amount);
        if (automatic) record({ operation: type, source, count: drawn });
        if (trace) trace.draw += drawn;
        break;
      }
      case 'retain-block':
        actor.retainBlock = true;
        if (automatic) record({ operation: type, source });
        if (trace) trace.retainsBlock = true;
        break;
      case 'add-card':
        addCard(combat, effect, trace, record, source);
        break;
      case 'summon':
        if (combat.enemies.filter(enemy => enemy.hp > 0).length < 3) {
          const definition = combat.summons.find(enemy => enemy.id === effect.enemyId);
          combat.enemies.push(createEnemy(combat, definition, rng));
          if (automatic) record({ operation: type, source, enemyId: definition.id });
        }
        break;
      default:
        throw new TypeError(`Unknown combat effect: ${type}`);
    }
    if (checkCombatOutcome(combat)) return;
  }
}

export function inspectCardPlay(state, cardInstanceId, targetId) {
  const combat = state.combat ?? state;
  const index = combat.hand?.findIndex(card => card.id === cardInstanceId) ?? -1;
  const card = index >= 0 ? getCardDefinition(combat, combat.hand[index]) : null;
  const targetMode = card?.targetMode ?? null;
  const enemies = combat.enemies?.filter(enemy => enemy.hp > 0) ?? [];
  const legalTargets = ['single-enemy', 'all-enemies'].includes(targetMode) ? enemies.map(enemy => enemy.id) :
    targetMode === 'self' ? ['player'] : [];
  const validTarget = targetId == null ? targetMode !== 'single-enemy' : legalTargets.includes(targetId);
  let reason = null;
  if (combat.phase !== COMBAT_PHASES.PLAYER || (combat !== state && state.phase !== 'combat')) reason = 'Not in player action phase';
  else if (!card) reason = 'Card is not in hand';
  else if (card.cost === null) reason = 'Card is unplayable';
  else if (card.cost > combat.player.energy) reason = 'Not enough energy';
  else if (!validTarget) reason = 'Illegal target';
  return { combat, card, index, legalTargets, reason };
}

function cardTargets(combat, card, targetId) {
  switch (card.targetMode) {
    case 'single-enemy': return [combat.enemies.find(enemy => enemy.id === targetId)];
    case 'all-enemies': return combat.enemies.filter(enemy => enemy.hp > 0);
    case 'self': return [combat.player];
    default: return [];
  }
}

// Both preview and real play execute this transition; the trace is optional.
export function resolveCardPlay(combat, card, index, targetId, trace, record) {
  const rng = restoreRng(combat.rng);
  const [instance] = combat.hand.splice(index, 1);
  combat.player.energy -= card.cost;
  applyEffects(combat, rng, card.effects, { selected: cardTargets(combat, card, targetId), fromCard: true, trace, record,
    source: record && { kind: 'card', id: instance.cardId, cardInstanceId: instance.id } });
  if (card.type === 'power') combat.powers.push(instance);
  else if (card.flags.exhaust) combat.exhaustPile.push(instance);
  else combat.discardPile.push(instance);
  combat.rng = rng.serialize();
  return combat;
}

export function previewCardPlay(state, cardInstanceId, targetId) {
  const { combat, card, index, legalTargets, reason } = inspectCardPlay(state, cardInstanceId, targetId);
  const trace = {
    playable: reason === null,
    reason,
    cost: card?.cost ?? null,
    targetMode: card?.targetMode ?? null,
    legalTargets,
    blockGain: 0,
    hits: 0,
    targets: [],
    playerStatusesApplied: {},
    draw: 0,
    energyGain: 0,
    heal: 0,
    exhausts: !!card?.flags.exhaust && card.type !== 'power',
    isPower: card?.type === 'power',
  };
  if (reason) return trace;
  trace.recoil = { blocked: 0, hpLoss: 0 };
  const selected = new Set(cardTargets(combat, card, targetId).map(actor => actor.id));
  const affectsAll = card.effects.some(effect => effect.target === 'all-enemies');
  const hitsSelf = card.effects.some(effect => effect.type === 'attack' &&
    (effect.target === 'self' || (!effect.target && card.targetMode === 'self')));
  trace.targets = [...combat.enemies, ...(hitsSelf ? [combat.player] : [])]
    .filter(actor => actor.hp > 0 && (selected.has(actor.id) || affectsAll || actor === combat.player))
    .map(({ id, hp, block }) => ({ id, hpBefore: hp, blockBefore: block,
      damagePerHit: 0, hits: 0, totalDamage: 0, blocked: 0, hpLoss: 0, lethal: false, statusesApplied: {} }));
  // Top-level hits describes the card pattern; per-target hits counts those
  // actually resolved before death or a terminal outcome.
  trace.hits = card.effects.reduce((sum, effect) => sum + (effect.type === 'attack' ? effect.hits ?? 1 : 0), 0);
  const after = resolveCardPlay(structuredClone(combat), card, index, targetId, trace);
  for (const result of trace.targets) {
    const actor = result.id === combat.player.id ? after.player : after.enemies.find(enemy => enemy.id === result.id);
    result.hpAfter = actor.hp;
    result.blockAfter = actor.block;
  }
  const { hp: hpBefore, block: blockBefore, energy: energyBefore } = combat.player;
  const { hp: hpAfter, block: blockAfter, energy: energyAfter } = after.player;
  // Add back healing so hpLoss measures gross loss, including any loss that
  // was offset by a later effect on the same card.
  trace.player = {
    hpBefore, hpAfter, hpLoss: hpBefore + trace.heal - hpAfter, heal: trace.heal,
    blockBefore, blockAfter, blockGain: trace.blockGain, energyBefore, energyAfter, lethal: hpAfter === 0,
  };
  return trace;
}
