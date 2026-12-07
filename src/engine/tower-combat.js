import {
  applyDamage, applyEffects, attackDamage, checkCombatOutcome, createEnemy, decayTimedDebuffs, drawCards,
  getEnemyIntent, resolveCardDefinition, statusAmount, tickEndOfTurnPowers, tickPoison,
} from './effects.js';
import { restoreRng } from './rng.js';
import { check, COMBAT_PHASES } from './types.js';
import { carriedEraHP, permanentEraCards } from './world-era-combat.js';
import { eraNodeRng } from './world-era-map.js';
import { CURSE_CARDS, STATUS_CARDS } from '../worlds/affliction-cards.js';
import { ERA_PACKS } from '../worlds/era-rules.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { eraFaction } from '../worlds/era-factions.js';
import { CLASP, ERA_COUNTDOWN_CURSES, eraModifiers, FREQUENCY_JAM } from '../worlds/era-items.js';
import { isTrainingCard } from '../worlds/hamlet-rules.js';
import { getHeroClass } from '../worlds/heroes.js';
import { getTravelerJob } from '../worlds/traveler-jobs.js';
import {
  clampTowerEnergy, isTowerCurse, masterworkRank, TOWER_CARDS, TOWER_CURSES, TOWER_RELICS, TOWER_STATUSES,
} from '../worlds/tower-keywords.js';

const { PLAYER } = COMBAT_PHASES;
const { eraOp: jamOp, 'zh-CN': jamNameZh, ...jamCard } = FREQUENCY_JAM;
const nullRng = { nextInt: () => 0 };
const hiddenDraw = { id: null, cardId: null };

export const carriedTowerHP = carriedEraHP;
export const towerModifiers = (items = []) => [
  ...eraModifiers(items), ...TOWER_RELICS.filter(relic => items.includes(relic.id)),
];

const livingEnemies = combat => combat.enemies.filter(enemy => enemy.hp > 0);
const definitionFor = (combat, instance) => combat.cards.find(def => def.id === instance.cardId);
const isTempered = (fight, instance) => fight.tower.temperUpgrades.includes(instance.id);
const faceFor = (fight, instance, def = definitionFor(fight.combat, instance)) =>
  def ? resolveCardDefinition(def, instance.upgraded || isTempered(fight, instance)) : null;
const chargesUsed = ({ masterworkChargesUsed }, id) => Object.hasOwn(masterworkChargesUsed, id) ? masterworkChargesUsed[id] : 0;
const mastered = (fight, instance) => {
  const rank = masterworkRank(instance) + Number(isTempered(fight, instance));
  const used = chargesUsed(fight.tower, instance.id);
  return { rank, remaining: Math.max(0, rank - used) };
};

// The effective face includes combat-only upgrades, remaining strong plays and pre-payment H.
export function resolveTowerCardDef(fight, instance) {
  const card = faceFor(fight, instance);
  check(card, 'tower card', `unknown definition ${instance.cardId}`);
  const mastery = card.masterwork ? mastered(fight, instance) : null;
  const bonus = mastery?.remaining ? Math.min(6, 2 * mastery.rank) : 0;
  const scaling = (card.hpLossScale ?? 0) * Math.min(fight.tower.hpLossCount, 4);
  if (bonus || scaling) card.effects = card.effects.map(effect => effect.type === 'attack' ?
    { ...effect, amount: effect.amount + bonus + scaling } : effect);
  if (mastery) card.masterworkRemaining = mastery.remaining;
  return card;
}

function towerSetup(state, node, encounter, options) {
  const { heroId, jobId, items = [] } = state;
  const job = getTravelerJob(jobId);
  const { maxEnergy, drawPerTurn, maxHandSize } = { ...(job?.combat ?? getHeroClass(heroId)), ...options.player };
  const permanent = job ? [...job.starterCards, ...job.jobCards, ...Object.values(ERA_PACKS).flatMap(pack => pack.cards)] :
    permanentEraCards(heroId);
  const catalog = [...permanent, ...CURSE_CARDS, ...ERA_COUNTDOWN_CURSES.map(curse => curse.card), jamCard,
    ...(options.boundCards ?? EXPEDITION_WORLDS[node.world]?.boundSkills.map(skill => skill.card) ?? []),
    ...TOWER_CARDS, ...(options.cards ?? [])];
  const owned = new Set(state.deck.map(instance => instance.cardId));
  const cards = catalog.filter(card => owned.has(card.id));
  check(cards.length === owned.size && new Set(cards.map(card => card.id)).size === owned.size && ![...owned].some(isTowerCurse),
    'tower combat', 'unknown or duplicate master deck definition');
  const deck = state.deck.map(({ id, cardId, upgraded, forgeRank }) => ({ id, cardId, upgraded,
    ...(catalog.find(def => def.id === cardId).masterwork && { forgeRank: masterworkRank({ forgeRank }) }),
  }));
  const modifiers = [...towerModifiers(items), ...(options.modifiers ?? [])];
  const cardEffects = card => [...card.effects, ...(card.upgrade?.effects ?? []), ...(card.endTurnInHand ?? [])];
  for (const card of options.injectableCards ?? []) if (!cards.some(def => def.id === card.id)) cards.push(card);
  const effects = [...encounter.enemies, ...(encounter.summons ?? [])].flatMap(enemy => enemy.intents.flatMap(intent => intent.effects));
  effects.push(...cards.flatMap(cardEffects), ...modifiers.flatMap(modifier => Object.values(modifier.hooks ?? {}).flat()),
    ...(options.assistDef ? cardEffects(options.assistDef) : []));
  for (const effect of effects) {
    if (effect.type !== 'add-card' || cards.some(card => card.id === effect.cardId)) continue;
    const def = [...STATUS_CARDS, ...TOWER_CURSES, ...catalog].find(card => card.id === effect.cardId);
    check(def, 'tower combat', `unknown injectable card ${effect.cardId}`);
    cards.push(def);
    effects.push(...cardEffects(def));
  }
  if (options.assistDef) {
    const { id } = options.assistDef;
    deck.push({ id, cardId: id, upgraded: false });
    cards.push(options.assistDef);
  }
  const rng = options.startRng ?? eraNodeRng(state, node, 'combat', options.targetId ?? null);
  return { player: { hp: state.hp, maxHp: state.maxHP, maxEnergy, drawPerTurn, maxHandSize }, deck, cards, modifiers, rng };
}

function capStartingStatuses(actor) {
  for (const { id, cap } of Object.values(TOWER_STATUSES)) {
    if (statusAmount(actor, id) > cap) actor.statuses[id] = cap;
  }
}

function reserveAssist(combat, id) {
  if (combat.phase !== PLAYER) return;
  for (const pile of [combat.hand, combat.drawPile, combat.discardPile]) {
    const index = pile.findIndex(instance => instance.id === id);
    if (index < 0) continue;
    check(combat.hand.length > 0, 'tower combat', 'missing opening hand');
    const [assist] = pile.splice(index, 1, ...(pile === combat.hand ? [] : [combat.hand.pop()]));
    combat.hand.unshift(assist);
    return;
  }
  check(false, 'tower combat', 'missing opening assist');
}

// Same setup inputs as Era, plus optional injected definitions, modifier hooks and curse immunity.
// Internal adapters are supplied by the caller, never attached to a fight.
export function startTowerCombat(state, node, encounter, options = {}, record, hooks) {
  const setup = towerSetup(state, node, encounter, options);
  const startRng = setup.rng.serialize();
  const rng = restoreRng(startRng);
  const combat = {
    phase: PLAYER, turn: 0, rng: startRng,
    player: { ...setup.player, id: 'player', block: 0, energy: 0, statuses: {}, retainBlock: false },
    enemies: [], nextEnemyId: 1, nextTempId: 1,
    hand: [], drawPile: rng.shuffle(setup.deck), discardPile: [], exhaustPile: [], powers: [],
    cards: structuredClone(setup.cards), modifiers: structuredClone(setup.modifiers), summons: structuredClone(encounter.summons ?? []),
  };
  const fight = { kind: 'fight', visit: options.visit, r: node.r, entryHP: state.hp, startRng, inputs: [], combat,
    sidecar: { stunTarget: null, firstAttackUsed: false },
    tower: { hpLossCount: 0, temperUpgrades: [], stanceUsed: [], masterworkChargesUsed: {}, usedRelics: [],
      curseImmunity: Number(options.curseImmunity === 1), activeCurseIds: [], assistId: options.assistDef?.id ?? null,
      trainingIds: state.deck.filter(isTrainingCard).map(instance => instance.id) },
  };
  const innate = instance => faceFor(fight, instance).flags.innate;
  combat.drawPile = [...combat.drawPile.filter(innate), ...combat.drawPile.filter(instance => !innate(instance))];
  combat.enemies = encounter.enemies.map(def => createEnemy(combat, def, nullRng));
  combat.enemies.forEach(enemy => {
    capStartingStatuses(enemy);
    hooks?.initializeEnemy?.(enemy);
  });
  const step = { fight, rng, record, hooks };
  hooks?.prepareOpening?.(step);
  fireHooks(step, 'onCombatStart');
  if (combat.phase === PLAYER) {
    for (const enemy of livingEnemies(combat)) {
      if (enemy.definition.randomStart) enemy.intentIndex = rng.nextInt(0, enemy.definition.intents.length - 1);
    }
    startPlayerTurn(step);
  }
  if (options.assistDef && !hooks?.reserveOpeningAssist) reserveAssist(combat, options.assistDef.id);
  combat.rng = rng.serialize();
  return fight;
}

function countLoss(fight, before) {
  if (fight.combat.player.hp < before) fight.tower.hpLossCount++;
}

function giveRelicBlock(step, id, block, trace) {
  const { player } = step.fight.combat;
  const before = player.block;
  player.block += block;
  if (trace) trace.blockGain += block;
  step.record?.({ operation: 'block', source: { kind: 'relic', id }, before, after: player.block });
  return block;
}

function fireTowerRelic(step, trigger, trace) {
  const { combat, tower } = step.fight;
  const relic = combat.modifiers.find(def => def.trigger === trigger);
  if (!relic || tower.usedRelics.includes(relic.id)) return 0;
  tower.usedRelics.push(relic.id);
  return giveRelicBlock(step, relic.id, relic.block, trace);
}

function drawIntoHand(step, amount) {
  const { combat } = step.fight;
  const { hand, player } = combat;
  const before = hand.length;
  const discard = combat.discardPile;
  const count = drawCards(combat, step.rng, amount);
  if (step.forecast) {
    // Count draws and overflow, but neither identify nor run hooks for a concealed draw.
    hand.fill(hiddenDraw, before);
    if (combat.discardPile !== discard) {
      combat.drawPile.fill(hiddenDraw);
      combat.discardPile.fill(hiddenDraw);
    }
  } else {
    for (const instance of hand.slice(before)) {
      if (instance.cardId === 'overheat') player.energy = Math.max(0, player.energy - 1);
    }
  }
  return count;
}

function effectTargets(combat, actor, selected, target) {
  if (target === 'self') return [actor];
  if (target === 'target') return selected;
  return actor === combat.player ? combat.enemies : [combat.player];
}

function resolveHits(step, effect, context) {
  const { fight, rng } = step;
  const { combat } = fight;
  const { actor, selected } = context;
  const targets = effectTargets(combat, actor, selected, effect.target ?? 'target');
  // Delegate each hit and its Thorns retaliation as one unit. Observe HP before
  // the next hit, when Cork Bracer can still change that hit's Block absorption.
  const hit = { ...effect, hits: 1, target: 'target' };
  for (let i = 0; i < (effect.hits ?? 1); i++) {
    for (const target of targets) {
      if (target.hp <= 0) continue;
      const before = combat.player.hp;
      const observe = step.hooks?.afterHit;
      const preHit = observe && { preBlock: target.block, preHP: target.hp, modifiedDamage: attackDamage(hit.amount, actor, target) };
      applyEffects(combat, rng, [hit], { ...context, selected: [target] });
      observe?.(step, { ...preHit, actor, target, ...context });
      countLoss(fight, before);
      if (target === combat.player && actor !== target && combat.player.hp < before) {
        fireTowerRelic(step, 'enemy-attack-hp-loss');
      }
      if (combat.phase !== PLAYER || actor.hp === 0) return;
    }
    if (!targets.some(target => target.hp > 0)) break;
  }
}

// Shared effects retain Classic formulas, recording and RNG. Only boundaries
// requiring observation or a Tower rule are intercepted here.
function runEffects(step, effects, opts = {}) {
  const { fight, rng, record } = step;
  const { combat, tower } = fight;
  const { actor = combat.player, selected = [], source, trace } = opts;
  const context = { ...opts, actor, selected, record };
  for (const effect of effects) {
    if (combat.phase !== PLAYER || actor.hp === 0) return;
    const beforeHp = combat.player.hp;
    const count = combat.enemies.length;
    const status = effect.type === 'status' && (step.hooks?.statusRule?.(effect.status) ??
      (Object.hasOwn(TOWER_STATUSES, effect.status) && TOWER_STATUSES[effect.status]));
    if (effect.type === 'attack') {
      resolveHits(step, effect, context);
      continue; // HP was observed hit by hit.
    } else if (effect.type === 'draw') {
      const count = drawIntoHand(step, effect.amount);
      if (record && source && ['relic', 'blessing', 'hand'].includes(source.kind)) record({ operation: 'draw', source, count });
      if (trace) trace.draw += count;
    } else if (status) {
      for (const target of effectTargets(combat, actor, selected, effect.target ?? 'self')) {
        const before = statusAmount(target, status.id);
        const amount = Math.max(0, Math.min(status.cap, before + effect.amount)) - before;
        if (amount && target.hp > 0) {
          applyEffects(combat, rng, [{ ...effect, amount, target: 'target' }], { ...context, selected: [target] });
          step.hooks?.afterStatus?.(step, { target, status: status.id, before, amount, ...context });
        }
      }
    } else if (effect.type === 'add-card' && isTowerCurse(effect.cardId)) {
      // Injections are public; track presence without consulting concealed pile contents.
      if (tower.activeCurseIds.includes(effect.cardId)) continue;
      if (tower.curseImmunity) tower.curseImmunity = 0;
      else {
        tower.activeCurseIds.push(effect.cardId);
        applyEffects(combat, rng, [{ ...effect, amount: 1 }], context);
      }
    } else {
      applyEffects(combat, rng, [effect], context);
      if (combat.enemies.length > count) {
        const summoned = combat.enemies[count];
        capStartingStatuses(summoned);
        step.hooks?.initializeEnemy?.(summoned);
      }
    }
    countLoss(fight, beforeHp);
    if (checkCombatOutcome(combat)) return;
  }
}

function fireHooks(step, timing) {
  const { combat } = step.fight;
  const copies = new Map();
  for (const modifier of combat.modifiers) {
    const effects = modifier.hooks?.[timing] ?? [];
    if (!effects.length) continue;
    const copy = (copies.get(modifier.id) ?? 0) + 1;
    copies.set(modifier.id, copy);
    runEffects(step, effects, { source: { kind: modifier.scope ? 'blessing' : 'relic', id: modifier.id,
      scope: modifier.scope ?? 'run', timing, copy } });
    if (combat.phase !== PLAYER) return;
  }
}

function morningRite(actor) {
  const amount = statusAmount(actor, 'morning-rite');
  if (amount && actor.hp > 0) actor.statuses.strength = statusAmount(actor, 'strength') + amount;
  return actor.hp > 0 ? amount : 0;
}

function startPlayerTurn(step, trace) {
  const { fight, record } = step;
  const { combat } = fight;
  const { player } = combat;
  combat.turn++;
  if (combat.turn > 1 && !player.retainBlock) player.block = 0;
  const startBonus = combat.turn === 1 ? player.energy : 0;
  const beforeHp = player.hp;
  tickPoison(combat, player, record);
  countLoss(fight, beforeHp);
  if (combat.phase !== PLAYER) {
    // Preserve Era's terminal snapshot on lethal Poison without running start hooks.
    player.energy = player.maxEnergy + startBonus;
    return;
  }
  const riteStrength = morningRite(player);
  const energized = statusAmount(player, 'energized');
  const overload = statusAmount(player, 'overload');
  player.energy = clampTowerEnergy(player.maxEnergy, energized, overload) + startBonus;
  delete player.statuses.energized;
  delete player.statuses.overload;
  const offsetBlock = energized && overload ? fireTowerRelic(step, 'energy-offset') : 0;
  if (trace) Object.assign(trace, { energized, overload, riteStrength, offsetBlock });
  fireHooks(step, 'onTurnStart');
  if (combat.phase === PLAYER) {
    const draw = step.hooks?.turnDraw?.(step, player.drawPerTurn, trace);
    const capacity = player.maxHandSize;
    player.maxHandSize -= draw?.reservedSlots ?? 0;
    const drawn = drawIntoHand(step, draw?.budget ?? player.drawPerTurn);
    player.maxHandSize = capacity;
    if (combat.turn === 1 && step.hooks?.reserveOpeningAssist && fight.tower.assistId) reserveAssist(combat, fight.tower.assistId);
    step.hooks?.afterTurnDraw?.(step, draw, drawn, trace);
  }
}

function temperTargets(fight, played, count) {
  if (!count) return [];
  const { combat, tower } = fight;
  return combat.hand.filter(instance => {
    if (instance === played || instance === hiddenDraw || instance.cardId === jamCard.id || instance.id === tower.assistId ||
        instance.cardId.startsWith('assist-') || isTrainingCard(instance) || tower.trainingIds.includes(instance.id) ||
        isTempered(fight, instance)) return false;
    const def = definitionFor(combat, instance);
    return def.masterwork || (!instance.upgraded && def.type !== 'curse' && def.upgrade);
  }).slice(0, count).map(instance => instance.id);
}

export function inspectTowerPlay(fight, instanceId, targetId, items = [], hooks) {
  const { combat, sidecar, tower } = fight;
  const { player } = combat;
  const index = combat.hand.findIndex(instance => instance.id === instanceId);
  const instance = combat.hand[index];
  const face = instance ? resolveTowerCardDef(fight, instance) : null;
  const quote = face && hooks?.quote?.(fight, instance, face, index);
  const card = quote?.card ?? face;
  const isJam = card?.id === jamCard.id;
  const playableCard = card && card.cost !== null && !card.unplayable;
  const bloodActive = statusAmount(player, 'blood-cost') > 0;
  const stance = playableCard && card.heavy && !bloodActive && player.energy >= 1 && player.energy < card.cost &&
    !tower.stanceUsed.includes(instanceId);
  const mode = stance ? 'stance' : 'normal';
  const targetMode = stance ? 'self' : card?.targetMode ?? null;
  const enemies = livingEnemies(combat);
  const legalTargets = ['single-enemy', 'all-enemies'].includes(targetMode) ? enemies.filter(enemy => !isJam ||
    (enemy.id !== sidecar.stunTarget && eraFaction(enemy.definition.id) === 'furnace-kin')).map(enemy => enemy.id) :
    targetMode === 'self' ? ['player'] : [];
  const validTarget = targetId == null ? targetMode !== 'single-enemy' : legalTargets.includes(targetId);
  const bloodHp = playableCard && bloodActive && !quote?.energyOnly && card.cost > 0 ? 3 * card.cost : 0;
  const cost = stance ? 1 : bloodHp ? 0 : card?.cost ?? null;
  const selfHp = playableCard && !stance ? card.selfHpCost ?? 0 : 0;
  const painHp = playableCard ? combat.hand.filter(other => other !== instance && other.cardId === 'pain').length : 0;
  const hpBefore = player.hp;
  const paidHp = hpBefore - (bloodHp + selfHp + painHp);
  let reason = null;
  if (combat.phase !== PLAYER) reason = 'Not in player action phase';
  else if (!card) reason = 'Card is not in hand';
  else if (!playableCard) reason = 'Card is unplayable';
  else if (cost > player.energy || (quote?.minimumEnergy ?? 0) > player.energy) reason = 'Not enough energy';
  else if (isJam && !legalTargets.length) reason = 'No unstunned Furnace-kin target';
  else if (!validTarget) reason = isJam ? 'Illegal Frequency Jam target' : 'Illegal target';
  const blockedByLethal = !reason && paidHp < 1;
  if (blockedByLethal) reason = 'HP cost would be lethal';
  const hpCostBreakdown = { bloodHp, selfHp, painHp, hpBefore, hpAfter: reason ? hpBefore : paidHp, blockedByLethal };
  const firstAttack = !reason && !stance && card.type === 'attack' && !sidecar.firstAttackUsed;
  const claspBlock = firstAttack && items.includes(CLASP) ? (2 * hpBefore <= player.maxHp ? 8 : 4) : 0;
  return { combat, index, card, reason, legalTargets, cost, targetMode, firstAttack, claspBlock, mode, hpCostBreakdown,
    eraOp: isJam ? jamOp : null, temperTargets: reason || stance ? [] : temperTargets(fight, instance, card.temper),
    masterworkRemaining: card?.masterworkRemaining ?? null, ...(quote && { quote }) };
}

function beginStep(fight, record, forecast = false, hooks) {
  const working = hooks?.copySidecar && Object.isFrozen(fight.combat.cards) ? copyFrozenFight(fight, hooks) : structuredClone(fight);
  if (forecast) working.combat.drawPile.fill(hiddenDraw);
  return { fight: working, rng: restoreRng(working.combat.rng), record, forecast, hooks };
}

// Internal adapters on immutable reducer states can share definitions and card
// instances. Transitions only move instances; they mutate actor records and piles.
function copyFrozenFight(fight, hooks) {
  const { combat, sidecar, tower } = fight;
  const actor = entity => ({ ...entity, statuses: { ...entity.statuses } });
  return { ...fight, sidecar: { ...sidecar }, tower: structuredClone(tower), ...hooks.copySidecar(fight),
    combat: { ...combat, player: actor(combat.player), enemies: combat.enemies.map(actor), hand: [...combat.hand],
      drawPile: [...combat.drawPile], discardPile: [...combat.discardPile], exhaustPile: [...combat.exhaustPile], powers: [...combat.powers] } };
}

function finishStep(step) {
  step.fight.combat.rng = step.rng.serialize();
  return step.fight;
}

function payHp(step, amount, cause, instance) {
  if (!amount) return;
  const { player } = step.fight.combat;
  const before = player.hp;
  applyDamage(player, amount, { ignoreBlock: true });
  countLoss(step.fight, before);
  step.record?.({ operation: 'lose-hp', source: { kind: cause === 'pain' ? 'hand' : 'card', id: instance.cardId,
    cardInstanceId: instance.id }, before, after: player.hp, cause });
}

function selectedActors(combat, mode, targetId) {
  if (mode === 'single-enemy') return [combat.enemies.find(enemy => enemy.id === targetId)];
  if (mode === 'all-enemies') return livingEnemies(combat);
  if (mode === 'self') return [combat.player];
  return [];
}

function transitionPlay(step, plan, targetId, trace) {
  const { combat, sidecar, tower } = step.fight;
  const { player } = combat;
  const { card, index, cost, targetMode, mode, hpCostBreakdown, claspBlock, eraOp, firstAttack } = plan;
  const { bloodHp, selfHp } = hpCostBreakdown;
  const stance = mode === 'stance';
  const beforeHand = step.hooks?.afterPlay && [...combat.hand];
  const [instance] = combat.hand.splice(index, 1);
  step.hooks?.beforePlay?.(step, { instance, plan, trace });
  player.energy -= cost;
  if (bloodHp) {
    delete player.statuses['blood-cost'];
    payHp(step, bloodHp, 'blood-cost', instance);
  }
  payHp(step, selfHp, 'self-hp-cost', instance);
  for (const pain of combat.hand.filter(other => other.cardId === 'pain')) payHp(step, 1, 'pain', pain);
  if (claspBlock) giveRelicBlock(step, CLASP, claspBlock, trace);
  if (stance) tower.stanceUsed.push(instance.id);
  else {
    if (plan.temperTargets.length) {
      tower.temperUpgrades.push(...plan.temperTargets);
      fireTowerRelic(step, 'temper-change', trace);
    }
    if (plan.masterworkRemaining > 0) {
      tower.masterworkChargesUsed = { ...tower.masterworkChargesUsed, [instance.id]: chargesUsed(tower, instance.id) + 1 };
    }
  }
  const selected = selectedActors(combat, targetMode, targetId);
  const effects = stance ? [{ type: 'block', amount: 6 }] : card.effects;
  if (trace) traceTargets(trace, combat, effects, selected);
  runEffects(step, effects, { selected, fromCard: true, trace, source: { kind: 'card', id: instance.cardId, cardInstanceId: instance.id } });
  const destination = step.hooks?.destination?.(step, { instance, plan, trace }) ??
    (!stance && card.type === 'power' ? 'powers' : !stance && card.flags.exhaust ? 'exhaustPile' : 'discardPile');
  combat[destination].push(instance);
  step.hooks?.afterPlay?.(step, { instance, plan, trace, beforeHand, destination });
  const pending = eraOp === jamOp ? targetId : sidecar.stunTarget;
  sidecar.stunTarget = livingEnemies(combat).some(enemy => enemy.id === pending) ? pending : null;
  sidecar.firstAttackUsed ||= firstAttack;
  return finishStep(step);
}

function traceTargets(trace, combat, effects, selected) {
  const actors = new Set(selected);
  for (const effect of effects) {
    if (!['attack', 'status'].includes(effect.type)) continue;
    for (const target of effectTargets(combat, combat.player, selected, effect.target ??
      (effect.type === 'attack' ? 'target' : 'self'))) actors.add(target);
  }
  trace.targets = [...combat.enemies, ...(effects.some(effect => effect.type === 'attack' &&
    (effect.target === 'self' || (!effect.target && selected.includes(combat.player)))) ? [combat.player] : [])]
    .filter(actor => actor.hp > 0 && actors.has(actor))
    .map(({ id, hp, block }) => ({ id, hpBefore: hp, blockBefore: block, damagePerHit: 0,
      hits: 0, totalDamage: 0, blocked: 0, hpLoss: 0, lethal: false, statusesApplied: {} }));
  trace.hits = effects.reduce((sum, effect) => sum + (effect.type === 'attack' ? effect.hits ?? 1 : 0), 0);
}

export function previewTowerPlay(fight, instanceId, targetId, items = [], hooks) {
  const plan = inspectTowerPlay(fight, instanceId, targetId, items, hooks);
  const { combat, card, reason, legalTargets, claspBlock, eraOp, cost, targetMode, mode, hpCostBreakdown,
    temperTargets, masterworkRemaining } = plan;
  const trace = { playable: reason === null, reason, legalTargets, claspBlock, cost, targetMode, mode, hpCostBreakdown,
    temperTargets, masterworkRemaining, masterworkRemainingAfter: masterworkRemaining,
    blockGain: 0, hits: 0, targets: [], playerStatusesApplied: {}, draw: 0, energyGain: 0, heal: 0,
    exhausts: mode === 'normal' && !!card?.flags.exhaust && card.type !== 'power',
    isPower: mode === 'normal' && card?.type === 'power' };
  hooks?.initPlayPreview?.(trace, plan);
  if (reason) return trace;
  trace.recoil = { blocked: 0, hpLoss: 0 };
  const after = transitionPlay(beginStep(fight, undefined, true, hooks), plan, targetId, trace);
  for (const result of trace.targets) {
    const actor = result.id === combat.player.id ? after.combat.player : after.combat.enemies.find(enemy => enemy.id === result.id);
    result.hpAfter = actor.hp;
    result.blockAfter = actor.block;
  }
  const { hp: hpBefore, block: blockBefore, energy: energyBefore } = combat.player;
  const { hp: hpAfter, block: blockAfter, energy: energyAfter } = after.combat.player;
  trace.player = { hpBefore, hpAfter, hpLoss: hpBefore + trace.heal - hpAfter, heal: trace.heal,
    blockBefore, blockAfter, blockGain: trace.blockGain, energyBefore, energyAfter, lethal: hpAfter === 0 };
  trace.hpLossCountAfter = after.tower.hpLossCount;
  if (masterworkRemaining > 0 && mode === 'normal') trace.masterworkRemainingAfter--;
  if (eraOp === jamOp) trace.stun = { targetId, originalIntent: structuredClone(getEnemyIntent(combat.enemies.find(enemy => enemy.id === targetId))),
    en: 'Stunned · skips this intent', 'zh-CN': '眩晕 · 跳过本次意图' };
  hooks?.finishPlayPreview?.(trace, after);
  return trace;
}

export function playTowerCard(fight, instanceId, targetId, items = [], record, hooks) {
  const plan = inspectTowerPlay(fight, instanceId, targetId, items, hooks);
  check(plan.reason === null, 'tower play', plan.reason);
  return transitionPlay(beginStep(fight, record, false, hooks), plan, targetId);
}

function temperPlate(actor) {
  const block = statusAmount(actor, 'temper-plate');
  if (block > 0) actor.block += block;
  if (block > 1) actor.statuses['temper-plate']--;
  else delete actor.statuses['temper-plate'];
  return block;
}

function transitionEndTurn(step, trace) {
  const { fight, record } = step;
  const { combat, sidecar, tower } = fight;
  const { player } = combat;
  tickEndOfTurnPowers(player);
  const temperPlateBlock = temperPlate(player);
  if (trace) trace.temperPlateBlock = temperPlateBlock;
  delete player.statuses['blood-cost'];
  fireHooks(step, 'onTurnEnd');
  for (const instance of [...combat.hand]) {
    if (combat.phase !== PLAYER) break;
    const endTurn = step.hooks?.handEnd?.(step, instance, trace) ?? faceFor(fight, instance)?.endTurnInHand;
    if (endTurn) runEffects(step, endTurn, { source: { kind: 'hand', id: instance.cardId,
      cardInstanceId: instance.id, timing: 'endTurnInHand' } });
  }
  if (combat.phase === PLAYER) {
    const doubtWeak = Number(combat.hand.some(instance => instance.cardId === 'doubt'));
    combat.hand = combat.hand.filter(instance => {
      const flags = faceFor(fight, instance)?.flags;
      if (!flags?.ethereal && flags?.retain) return true;
      step.hooks?.leaveHand?.(step, instance);
      if (flags?.ethereal) {
        combat.exhaustPile.push(instance);
        if (isTowerCurse(instance.cardId)) tower.activeCurseIds = tower.activeCurseIds.filter(id => id !== instance.cardId);
      } else combat.discardPile.push(instance);
      return false;
    });
    decayTimedDebuffs(player);
    if (doubtWeak) player.statuses.weak = statusAmount(player, 'weak') + doubtWeak;
    if (trace) trace.doubtWeak = doubtWeak;

    // Snapshot the current actors. Summons do not get a start or an intent yet.
    for (const enemy of [...combat.enemies]) {
      if (enemy.hp <= 0) continue;
      enemy.block = 0;
      tickPoison(combat, enemy);
      if (combat.phase !== PLAYER) break;
      if (enemy.hp <= 0) continue;
      morningRite(enemy);
      delete enemy.statuses.energized;
      delete enemy.statuses.overload;
      if (enemy.id !== sidecar.stunTarget) {
        runEffects(step, getEnemyIntent(enemy).effects, { actor: enemy, selected: [player],
          source: { kind: 'enemy', id: enemy.definition.id, enemyInstanceId: enemy.id } });
        step.hooks?.afterIntent?.(step, enemy);
      }
      if (checkCombatOutcome(combat)) break;
      if (enemy.hp <= 0) continue;
      tickEndOfTurnPowers(enemy);
      temperPlate(enemy);
      delete enemy.statuses['blood-cost'];
      decayTimedDebuffs(enemy);
      enemy.intentIndex = (enemy.intentIndex + 1) % enemy.definition.intents.length;
      step.hooks?.afterEnemyAction?.(step, enemy, trace);
      if (combat.phase !== PLAYER) break;
    }
    if (combat.phase === PLAYER) startPlayerTurn(step, trace);
  }
  sidecar.stunTarget = null;
  return finishStep(step);
}

export function endTowerTurn(fight, record, hooks) {
  check(fight.combat.phase === PLAYER, 'tower end turn', 'not in player action phase');
  return transitionEndTurn(beginStep(fight, record, false, hooks));
}

export function previewTowerEndTurn(fight, hooks) {
  const playable = fight.combat.phase === PLAYER;
  const trace = { playable, nextTurnEnergy: null, nextTurnWeak: null, doubtWeak: 0, temperPlateBlock: 0,
    energized: 0, overload: 0, riteStrength: 0, offsetBlock: 0 };
  hooks?.initEndPreview?.(trace);
  if (!playable) return trace;
  const { combat, tower } = transitionEndTurn(beginStep(fight, undefined, true, hooks), trace);
  // Forecast excludes concealed draw reactions (notably Overheat's Energy loss).
  if (combat.phase === PLAYER) {
    trace.nextTurnEnergy = combat.player.energy;
    trace.nextTurnWeak = statusAmount(combat.player, 'weak');
  }
  return { ...trace, outcome: combat.phase, hpAfter: combat.player.hp, blockAfter: combat.player.block,
    hpLossCountAfter: tower.hpLossCount };
}
