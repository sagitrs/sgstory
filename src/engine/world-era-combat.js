import { endTurn, playCard, startCombat } from './combat.js';
import { getEnemyIntent, inspectCardPlay, previewCardPlay } from './effects.js';
import { makeClimbAssist, permanentClimbCards } from './world-climb-combat.js';
import { check, COMBAT_PHASES, deepFreeze } from './types.js';
import { eraNodeRng } from './world-era-map.js';
import { CURSE_CARDS, STATUS_CARDS } from '../worlds/affliction-cards.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { eraFaction, validateEraFactionCoverage } from '../worlds/era-factions.js';
import { CLASP, ERA_COUNTDOWN_CURSES, eraModifiers, FREQUENCY_JAM } from '../worlds/era-items.js';
import { getHeroClass } from '../worlds/heroes.js';

export const permanentEraCards = permanentClimbCards;
const { eraOp: jamOp, 'zh-CN': jamNameZh, ...jamCard } = FREQUENCY_JAM;
const assistEffects = deepFreeze({
  ironback: [{ type: 'block', amount: 12 }, { type: 'draw', amount: 1 }],
  'rebel-scout': [{ type: 'attack', amount: 12 }, { type: 'status', status: 'vulnerable', amount: 2, target: 'target' }],
  mira: [{ type: 'block', amount: 8 }, { type: 'draw', amount: 1 }],
  'pipe-regulator': [{ type: 'attack', amount: 9 }, { type: 'status', status: 'weak', amount: 2, target: 'target' }],
});

export function makeEraAssist(eventId, ally) {
  const def = makeClimbAssist(eventId, ally);
  const effects = ['ironback-toll', 'watering-down-the-pot'].includes(eventId) && assistEffects[ally?.id];
  return def && effects ? { ...def, effects } : def;
}

export function eraCombatSetup(state, node, encounter, { targetId = null, assistDef = null, startRng, boundCards } = {}) {
  validateEraFactionCoverage([encounter]);
  const { maxEnergy, drawPerTurn, maxHandSize } = getHeroClass(state.heroId);
  const deck = state.deck.map(({ id, cardId, upgraded }) => ({ id, cardId, upgraded }));
  const catalog = [...permanentEraCards(state.heroId), ...CURSE_CARDS, ...ERA_COUNTDOWN_CURSES.map(curse => curse.card), jamCard,
    ...(boundCards ?? EXPEDITION_WORLDS[node.world].boundSkills.map(skill => skill.card))];
  const owned = new Set(deck.map(instance => instance.cardId));
  const cards = catalog.filter(card => owned.has(card.id));
  check(cards.length === owned.size, 'era combat', 'unknown master deck card');
  const modifiers = eraModifiers(state.items);
  const effects = [...encounter.enemies, ...(encounter.summons ?? [])].flatMap(enemy => enemy.intents.flatMap(intent => intent.effects));
  effects.push(...cards.flatMap(card => [...card.effects, ...(card.upgrade?.effects ?? []), ...(card.endTurnInHand ?? [])]),
    ...modifiers.flatMap(modifier => Object.values(modifier.hooks).flat()));
  for (const id of new Set(effects.filter(effect => effect.type === 'add-card').map(effect => effect.cardId))) {
    if (cards.some(card => card.id === id)) continue;
    const definition = STATUS_CARDS.find(card => card.id === id);
    check(definition, 'era combat', `unknown injectable card ${id}`);
    cards.push(definition);
  }
  if (assistDef) {
    deck.push({ id: assistDef.id, cardId: assistDef.id, upgraded: false });
    cards.push(assistDef);
  }
  return { player: { hp: state.hp, maxHp: state.maxHP, maxEnergy, drawPerTurn, maxHandSize }, deck, cards, encounter,
    modifiers, rng: (startRng ?? eraNodeRng(state, node, 'combat', targetId)).serialize() };
}

function reserveAssist(combat, id) {
  if (combat.phase !== COMBAT_PHASES.PLAYER) return;
  for (const pile of [combat.hand, combat.drawPile, combat.discardPile]) {
    const slot = pile.findIndex(instance => instance.id === id);
    if (slot < 0) continue;
    check(combat.hand.length > 0, 'era combat', 'missing opening hand');
    const [assist] = pile.splice(slot, 1, ...(pile === combat.hand ? [] : [combat.hand.pop()]));
    combat.hand.unshift(assist);
    return;
  }
  check(false, 'era combat', 'missing opening assist');
}

export function startEraCombat(state, node, encounter, options = {}, record) {
  const setup = eraCombatSetup(state, node, encounter, options);
  const combat = startCombat(setup, record);
  if (options.assistDef) reserveAssist(combat, options.assistDef.id);
  return { kind: 'fight', visit: options.visit, r: node.r, entryHP: state.hp, startRng: setup.rng, inputs: [],
    combat, sidecar: { stunTarget: null, firstAttackUsed: false } };
}

export function inspectEraPlay(fight, instanceId, targetId, items = []) {
  const inspection = inspectCardPlay(fight.combat, instanceId, targetId);
  const { combat, card } = inspection;
  const isJam = card?.id === FREQUENCY_JAM.id;
  if (isJam) {
    inspection.legalTargets = inspection.legalTargets.filter(id => id !== fight.sidecar.stunTarget &&
      eraFaction(combat.enemies.find(enemy => enemy.id === id).definition.id) === 'furnace-kin');
    if (inspection.reason === null || inspection.reason === 'Illegal target') {
      if (!inspection.legalTargets.length) inspection.reason = 'No unstunned Furnace-kin target';
      else if (!inspection.legalTargets.includes(targetId)) inspection.reason = 'Illegal Frequency Jam target';
    }
  }
  const { hp, maxHp } = combat.player;
  const firstAttack = inspection.reason === null && card.type === 'attack' && !fight.sidecar.firstAttackUsed;
  const claspBlock = firstAttack && items.includes(CLASP) ? (2 * hp <= maxHp ? 8 : 4) : 0;
  return { ...inspection, firstAttack, claspBlock, eraOp: isJam ? jamOp : null };
}

const withClaspBlock = (combat, block) => block ?
  { ...combat, player: { ...combat.player, block: combat.player.block + block } } : combat;

export function previewEraPlay(fight, instanceId, targetId, items = []) {
  const { reason, legalTargets, claspBlock, eraOp } = inspectEraPlay(fight, instanceId, targetId, items);
  // Do not run a preview transition on a target that passed only the shared checks.
  const jam = eraOp === jamOp;
  const result = previewCardPlay(withClaspBlock(fight.combat, claspBlock), instanceId, jam && reason ? null : targetId);
  const trace = { ...result, playable: reason === null, reason, legalTargets, claspBlock };
  if (claspBlock) {
    trace.blockGain += claspBlock;
    trace.player.blockGain += claspBlock;
    trace.player.blockBefore -= claspBlock;
  }
  if (jam && !reason) {
    const originalIntent = getEnemyIntent(fight.combat.enemies.find(enemy => enemy.id === targetId));
    trace.stun = { targetId, originalIntent, en: 'Stunned · skips this intent', 'zh-CN': '眩晕 · 跳过本次意图' };
  }
  return trace;
}

export function playEraCard(fight, instanceId, targetId, items = [], record) {
  const { reason, claspBlock, firstAttack, eraOp } = inspectEraPlay(fight, instanceId, targetId, items);
  check(reason === null, 'era play', reason);
  const working = withClaspBlock(fight.combat, claspBlock);
  if (claspBlock) record?.({ operation: 'block', source: { kind: 'relic', id: CLASP },
    before: fight.combat.player.block, after: working.player.block });
  const combat = playCard(working, instanceId, targetId, record);
  const pending = eraOp === jamOp ? targetId : fight.sidecar.stunTarget;
  const stunTarget = combat.enemies.some(enemy => enemy.id === pending && enemy.hp > 0) ? pending : null;
  return { ...fight, combat, sidecar: { stunTarget, firstAttackUsed: fight.sidecar.firstAttackUsed || firstAttack } };
}

export function endEraTurn(fight, record) {
  const stunned = fight.combat.enemies.find(enemy => enemy.id === fight.sidecar.stunTarget && enemy.hp > 0);
  let working = fight.combat;
  if (stunned) {
    // Copy the path to this one actor. Shared endTurn makes its own deep working copy.
    const intents = [...stunned.definition.intents];
    intents[stunned.intentIndex] = { type: 'wait', name: 'Stunned', effects: [] };
    working = { ...working, enemies: working.enemies.map(enemy => enemy === stunned ?
      { ...enemy, definition: { ...enemy.definition, intents } } : enemy) };
  }
  const combat = endTurn(working, record);
  if (stunned) combat.enemies.find(enemy => enemy.id === stunned.id).definition = stunned.definition;
  return { ...fight, combat, sidecar: { ...fight.sidecar, stunTarget: null } };
}

export const carriedEraHP = (entryHP, combat) => Math.min(entryHP, combat.player.hp);
