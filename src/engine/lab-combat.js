import { applyDamage, cardBlock, checkCombatOutcome, statusAmount } from './effects.js';
import { endTowerTurn, inspectTowerPlay, playTowerCard, previewTowerEndTurn, previewTowerPlay,
  resolveTowerCardDef, startTowerCombat } from './tower-combat.js';
import { COMBAT_PHASES, deepFreeze, isAffliction } from './types.js';
import { CURSE_CARDS, STATUS_CARDS } from '../worlds/affliction-cards.js';
import { ERA_COUNTDOWN_CURSES } from '../worlds/era-items.js';
import { LAB_CATALOG, labCard, labPack } from '../worlds/lab-catalog.js';
import { TOWER_CURSES } from '../worlds/tower-keywords.js';

const { PLAYER } = COMBAT_PHASES;
const negativeCards = [...CURSE_CARDS, ...STATUS_CARDS, ...TOWER_CURSES, ...ERA_COUNTDOWN_CURSES.map(curse => curse.card),
  ...LAB_CATALOG.packs.map(pack => pack.stressCard)];
const doomRule = { id: 'doom', cap: 30 };
const withAmount = (card, amount, extra) => ({ ...card, effects: [{ ...card.effects[0], amount, ...extra }, ...card.effects.slice(1)] });
const onEdge = (combat, index) => index >= 0 && (index === 0 || index === combat.hand.length - 1);
const flag = (step, cardId, trigger, amount = 1) => step.record?.({ operation: 'lab-trigger', cardId, trigger, amount });

function quote(fight, instance, face, index) {
  const { combat, lab } = fight;
  const { energy } = combat.player;
  const edge = onEdge(combat, index);
  let card = face, signature;
  switch (card.trigger) {
    case 'finale':
      if (!statusAmount(combat.player, 'blood-cost') && card.cost > 0 && energy === card.cost) {
        card = withAmount(card, card.effects[0].amount + card.bonus);
        signature = 'finale';
      }
      break;
    case 'step-dial':
      signature = energy >= 2 ? 'heavy' : 'light';
      if (energy >= 2) card = { ...withAmount(card, card.alternate), cost: 2 };
      break;
    case 'fold-guard':
      if (energy === 1) card = { ...withAmount(card, card.alternate), cost: 1 };
      break;
    case 'pickup':
      if (lab.playsThisTurn >= 2) {
        card = withAmount(card, card.effects[0].amount + card.bonus);
        signature = 'pickupCombo';
      }
      break;
    case 'flywheel':
      card = { ...withAmount(card, card.effects[0].amount, { hits: Math.min(energy, card.maxHits) }), cost: energy };
      return { card, edge, energyOnly: true, minimumEnergy: 1 };
    case 'edge':
      if (edge) { card = withAmount(card, card.alternate); signature = 'edgeBonus'; }
      break;
    case 'morph':
      if (lab.held[instance.id]) card = withAmount(card, card.alternate);
      break;
    case 'discount':
      if (lab.held[instance.id]) card = { ...card, cost: Math.max(1, card.cost - 1) };
      break;
    case 'needle': {
      const usesRemaining = Math.max(0, 2 - (lab.uses[instance.id] ?? 0));
      const micro = Object.fromEntries(Object.entries(card.micro).map(([lang, line]) => [lang, line.replace('{n}', usesRemaining)]));
      card = { ...card, usesRemaining, micro, flags: { ...card.flags, exhaust: usesRemaining <= 1 } };
      break;
    }
  }
  return { card, edge, signature };
}

function leaveHand({ fight }, instance) {
  if (Object.hasOwn(fight.lab.held, instance.id)) delete fight.lab.held[instance.id];
}

const curseConditions = {
  unspent: ({ combat }) => combat.player.energy > 0,
  'no-verdict': ({ lab }) => !lab.doomIncreasedThisTurn && !lab.enemyKilledThisTurn,
  'no-edge': ({ lab }) => !lab.playedFromEdgeThisTurn,
};

function hooksForOpening(sampleIds, stressCard, opensWithCurse) {
  return { ...labHooks, reserveOpeningAssist: true,
    prepareOpening({ fight }) {
      const { combat } = fight;
      const samples = sampleIds.map(id => combat.drawPile.find(instance => instance.id === id)).filter(Boolean);
      const edge = samples.find(instance => instance.cardId === 'lm-edge');
      combat.drawPile = [...(edge ? [edge, ...samples.filter(instance => instance !== edge)] : samples),
        ...combat.drawPile.filter(instance => !samples.includes(instance))];
      fight.lab = { playsThisTurn: 0, playedFromEdgeThisTurn: false, doomIncreasedThisTurn: false, enemyKilledThisTurn: false,
        held: {}, uses: {}, doomSources: {}, stressCardId: stressCard?.id ?? null, openingEnemyId: combat.enemies[0]?.id ?? null,
        openingEnemyActed: false, pendingCurse: opensWithCurse && !!stressCard };
    },
  };
}

const labHooks = {
  quote, leaveHand,
  copySidecar: ({ lab }) => ({ lab: { ...lab, held: { ...lab.held }, uses: { ...lab.uses }, doomSources: { ...lab.doomSources } } }),
  statusRule: status => status === 'doom' ? doomRule : undefined,
  initializeEnemy(enemy) {
    if (statusAmount(enemy, 'doom') > doomRule.cap) enemy.statuses.doom = doomRule.cap;
  },
  beforePlay(step, { instance, plan, trace }) {
    step.played = plan.card;
    step.fight.lab.playedFromEdgeThisTurn ||= plan.quote.edge;
    if (plan.quote.signature) {
      flag(step, instance.cardId, plan.quote.signature);
      if (trace) trace.signature = plan.quote.signature;
    }
  },
  afterStatus(step, { target, status, amount, source }) {
    const { combat, lab } = step.fight;
    if (status !== 'doom' || target === combat.player || amount <= 0) return;
    lab.doomIncreasedThisTurn = true;
    if (source?.kind === 'card') {
      lab.doomSources[target.id] = source.id;
      flag(step, source.id, 'doomApplied');
      flag(step, source.id, 'doomPoints', amount);
    }
  },
  afterHit(step, { actor, target, preBlock, preHP, modifiedDamage, source, trace }) {
    const { combat, lab } = step.fight;
    if (actor === combat.player && source?.kind === 'card' && step.played?.trigger === 'flywheel') flag(step, source.id, 'flywheelHits');
    if (target === combat.player || target.hp !== 0) return;
    lab.enemyKilledThisTurn = true;
    if (actor !== combat.player || source?.kind !== 'card' || actor.hp === 0) return;
    const excess = modifiedDamage - preBlock - preHP;
    const card = step.played;
    if (card?.trigger === 'exact' && excess === 0) {
      const gain = cardBlock(card.bonus, actor);
      actor.block += gain;
      if (trace) { trace.blockGain += gain; trace.exactKill = true; }
      flag(step, card.id, 'exactKills');
    } else if (card?.trigger === 'spill' && excess > 0) {
      const { enemies } = combat;
      const slot = enemies.indexOf(target);
      for (let offset = 1; offset < enemies.length; offset++) {
        const next = enemies[(slot + offset) % enemies.length];
        if (next.hp <= 0) continue;
        const totalDamage = Math.min(card.bonus, excess);
        const { hp, block } = next;
        const delta = applyDamage(next, totalDamage);
        if (trace) {
          trace.spill = { from: target.id, to: next.id, amount: totalDamage };
          trace.targets.push({ id: next.id, hpBefore: hp, blockBefore: block, damagePerHit: totalDamage, hits: 1,
            totalDamage, ...delta, lethal: next.hp === 0, statusesApplied: {}, secondary: true });
        }
        flag(step, card.id, 'spills');
        checkCombatOutcome(combat);
        break;
      }
    }
  },
  destination(step, { instance, plan, trace }) {
    if (plan.card.trigger !== 'needle') return undefined;
    const { combat, lab } = step.fight;
    const used = lab.uses[instance.id] = Math.min(2, (lab.uses[instance.id] ?? 0) + 1);
    const pile = used === 2 ? 'exhaustPile' : combat.hand.length >= combat.player.maxHandSize ? 'discardPile' : 'hand';
    if (pile === 'hand') flag(step, instance.cardId, 'returns');
    if (trace) trace.needleUsesRemaining = 2 - used;
    return pile;
  },
  afterPlay(step, { instance, plan, trace, beforeHand, destination }) {
    const { combat, lab } = step.fight;
    lab.playsThisTurn++;
    leaveHand(step, instance);
    if (trace) {
      trace.destination = destination;
      trace.exhausts = destination === 'exhaustPile';
    }
    for (const held of beforeHand) {
      if (held === instance) continue;
      if (!combat.hand.includes(held)) { leaveHand(step, held); continue; }
      const def = labCard(held.cardId);
      if (!def || lab.held[held.id]) continue;
      if (def.trigger === 'morph' && plan.cost >= 2) {
        lab.held[held.id] = true;
        const face = resolveTowerCardDef(step.fight, held);
        flag(step, held.cardId, 'morphs');
        trace?.handReactions.push({ instanceId: held.id, kind: 'morph', baseBlock: face.alternate,
          block: cardBlock(face.alternate, combat.player) });
      } else if (def.trigger === 'discount' && plan.card.type === 'skill') {
        const face = resolveTowerCardDef(step.fight, held);
        if (face.cost <= 1) continue;
        lab.held[held.id] = true;
        flag(step, held.cardId, 'discounts');
        trace?.handReactions.push({ instanceId: held.id, kind: 'discount', cost: Math.max(1, face.cost - 1) });
      }
    }
  },
  handEnd(step, instance, trace) {
    const curse = labCard(instance.cardId);
    if (!curse?.combatOnly) return undefined;
    const penalty = curseConditions[curse.trigger](step.fight);
    const loss = penalty ? Math.min(step.fight.combat.player.hp, 2) : 0;
    if (trace) {
      trace.curseHpLoss += loss;
      trace.stressCurses.push({ instanceId: instance.id, cardId: curse.id, hpLoss: loss, avoided: !penalty });
    }
    flag(step, curse.id, penalty ? 'penalties' : 'avoided');
    return penalty ? [{ type: 'lose-hp', amount: 2 }] : [];
  },
  afterIntent({ fight: { combat, lab } }, enemy) {
    if (combat.phase === PLAYER && lab.stressCardId && !lab.openingEnemyActed && enemy.id === lab.openingEnemyId) {
      lab.openingEnemyActed = true;
      lab.pendingCurse = true;
    }
  },
  afterEnemyAction(step, enemy, trace) {
    const { combat, lab } = step.fight;
    const doom = statusAmount(enemy, 'doom');
    if (doom < enemy.hp) return;
    const hpLoss = enemy.hp;
    applyDamage(enemy, hpLoss, { ignoreBlock: true });
    const cardId = lab.doomSources[enemy.id];
    if (cardId) flag(step, cardId, 'doomExecutes');
    trace?.doomExecutions.push({ targetId: enemy.id, hpLoss, doom });
    checkCombatOutcome(combat);
  },
  turnDraw({ fight: { combat, lab } }, initialBudget) {
    lab.playsThisTurn = 0;
    lab.playedFromEdgeThisTurn = lab.doomIncreasedThisTurn = lab.enemyKilledThisTurn = false;
    const { stressCardId } = lab;
    const pending = lab.pendingCurse;
    lab.pendingCurse = false;
    if (!pending || combat.hand.some(instance => instance.cardId === stressCardId) || combat.hand.length >= combat.player.maxHandSize) {
      return { budget: initialBudget };
    }
    return { budget: Math.max(0, initialBudget - 1), reservedSlots: 1, stressCardId };
  },
  afterTurnDraw(step, { stressCardId }, drawn, trace) {
    const { combat } = step.fight;
    if (trace) trace.hiddenDraw += drawn;
    if (!stressCardId) return;
    const instance = { id: `temp-${combat.nextTempId++}`, cardId: stressCardId, upgraded: false };
    combat.hand.push(instance);
    if (trace) trace.stressInjection = { instanceId: instance.id, cardId: stressCardId };
    step.record?.({ operation: 'inject', source: { kind: 'hand', id: stressCardId }, pile: 'hand', cardId: stressCardId,
      cardInstanceId: instance.id, upgraded: false });
  },
  initPlayPreview(trace, plan) {
    Object.assign(trace, { energySpent: plan.reason ? 0 : plan.cost, handReactions: [], hiddenDraw: 0 });
  },
  finishPlayPreview(trace, after) {
    trace.hiddenDraw = trace.draw;
    trace.outcome = after.combat.phase;
    for (const result of trace.targets) {
      const actor = after.combat.enemies.find(enemy => enemy.id === result.id);
      if (!actor) continue;
      const hpAfterPoison = actor.hp - statusAmount(actor, 'poison');
      if (hpAfterPoison > 0 && statusAmount(actor, 'doom') >= hpAfterPoison) result.doomExecuteAfterAction = true;
    }
  },
  initEndPreview(trace) {
    Object.assign(trace, { stressCurses: [], curseHpLoss: 0, doomExecutions: [], hiddenDraw: 0, stressInjection: null });
  },
};

function sanitizeEncounter(encounter, cards) {
  const negative = new Set([...negativeCards, ...cards].filter(isAffliction).map(card => card.id));
  const sanitize = enemy => ({ ...enemy, intents: enemy.intents.map(intent => {
    const effects = intent.effects.filter(effect => effect.type !== 'add-card' || !negative.has(effect.cardId));
    if (effects.length === intent.effects.length) return intent;
    return effects.length ? { ...intent, effects } : { type: 'wait', name: 'Wait', effects };
  }) });
  return { ...encounter, enemies: encounter.enemies.map(sanitize), summons: encounter.summons?.map(sanitize) };
}

export function startLabCombat(state, node, encounter, options = {}, record) {
  const { sampleIds = [], fightIndex = state.fightCount ?? 0, cards = [], ...setup } = options;
  const { mechanicIds, curseStress } = state.lab;
  const firstFight = node.r === 1 && fightIndex === 0;
  const stressCard = curseStress ? labPack(mechanicIds[fightIndex % mechanicIds.length]).stressCard : null;
  const selected = mechanicIds.flatMap(id => labPack(id).orderedCards);
  return startTowerCombat(state, node, sanitizeEncounter(encounter, cards), {
    ...setup, cards: [...selected, ...cards], injectableCards: stressCard ? [stressCard] : [],
  }, record, hooksForOpening(firstFight ? sampleIds : [], stressCard, firstFight));
}

export const resolveLabCardDef = (fight, instance) => quote(fight, instance, resolveTowerCardDef(fight, instance),
  fight.combat.hand.findIndex(other => other.id === instance.id)).card;
export const inspectLabPlay = (fight, instanceId, targetId = null, items = []) => inspectTowerPlay(fight, instanceId, targetId, items, labHooks);
export const playLabCard = (fight, instanceId, targetId = null, items = [], record) => playTowerCard(fight, instanceId, targetId, items, record, labHooks);
export const endLabTurn = (fight, record) => endTowerTurn(fight, record, labHooks);

const playPreviews = new WeakMap(), endPreviews = new WeakMap();
export function previewLabPlay(fight, instanceId, targetId = null, items = []) {
  if (!Object.isFrozen(fight)) return previewTowerPlay(fight, instanceId, targetId, items, labHooks);
  let entries = playPreviews.get(fight);
  if (!entries) playPreviews.set(fight, entries = new Map());
  const key = JSON.stringify([instanceId, targetId, items]);
  if (!entries.has(key)) entries.set(key, deepFreeze(previewTowerPlay(fight, instanceId, targetId, items, labHooks)));
  return entries.get(key);
}

export function previewLabEndTurn(fight) {
  if (!Object.isFrozen(fight)) return previewTowerEndTurn(fight, labHooks);
  if (!endPreviews.has(fight)) endPreviews.set(fight, deepFreeze(previewTowerEndTurn(fight, labHooks)));
  return endPreviews.get(fight);
}
