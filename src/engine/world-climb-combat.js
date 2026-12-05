import { startCombat } from './combat.js';
import { check, COMBAT_PHASES } from './types.js';
import { getHeroClass } from '../worlds/heroes.js';
import { STATUS_CARDS } from '../worlds/affliction-cards.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { CLIMB_PACKS, CLIMB_WORLDS } from '../worlds/climb-rules.js';
import { climbModifiers } from '../worlds/climb-relics.js';
import { HUNGOVER } from '../worlds/climb-afflictions.js';
import { climbRng } from './world-climb-map.js';

export function permanentClimbCards(heroId) {
  const hero = getHeroClass(heroId);
  return [...hero.starterCards, ...hero.classCards, ...CLIMB_WORLDS.flatMap(world => CLIMB_PACKS[world].cards)];
}

export function makeClimbAssist(eventId, ally) {
  if (!ally?.aidSide) return null;
  const order = ally.aidSide === 'order';
  return { id: `assist-${eventId}-${ally.id}`, name: ally.assistName?.en ?? `${ally.name.en} · Assist`,
    ...(ally.art && { art: ally.art }), description: 'Ally · this battle only', rarity: 'special', cost: 0,
    type: order ? 'skill' : 'attack', targetMode: order ? 'self' : 'single-enemy',
    effects: [{ type: order ? 'block' : 'attack', amount: 10 }], flags: { innate: true, retain: true, exhaust: true } };
}

export function climbCombatSetup(state, node, encounter, { targetId = null, assistDef = null } = {}) {
  const { maxHp, maxEnergy, drawPerTurn, maxHandSize } = getHeroClass(state.heroId);
  const deck = state.deck.map(({ id, cardId, upgraded }) => ({ id, cardId, upgraded }));
  const catalog = [...permanentClimbCards(state.heroId), HUNGOVER.card,
    ...EXPEDITION_WORLDS[node.world].boundSkills.map(skill => skill.card)];
  const owned = new Set(deck.map(instance => instance.cardId));
  const cards = catalog.filter(card => owned.has(card.id));
  check(cards.length === owned.size, 'climb combat', 'unknown master deck card');
  const effects = [...encounter.enemies, ...(encounter.summons ?? [])]
    .flatMap(enemy => enemy.intents.flatMap(intent => intent.effects));
  const injectable = new Set([...effects, ...cards.flatMap(card => [...card.effects, ...(card.upgrade?.effects ?? [])])]
    .filter(effect => effect.type === 'add-card').map(effect => effect.cardId));
  for (const id of injectable) {
    if (cards.some(card => card.id === id)) continue;
    const definition = STATUS_CARDS.find(card => card.id === id);
    check(definition, 'climb combat', `unknown injectable card ${id}`);
    cards.push(definition);
  }
  if (assistDef) {
    deck.push({ id: assistDef.id, cardId: assistDef.id, upgraded: false });
    cards.push(assistDef);
  }
  return { player: { hp: state.hp, maxHp, maxEnergy, drawPerTurn, maxHandSize }, deck, cards, encounter,
    modifiers: climbModifiers(state.items), rng: climbRng(state.seed, node.world, node.r, node.col, 'combat', targetId).serialize() };
}

function reserveAssist(combat, id) {
  if (combat.phase !== COMBAT_PHASES.PLAYER) return;
  const index = combat.hand.findIndex(instance => instance.id === id);
  if (index >= 0) {
    combat.hand.unshift(...combat.hand.splice(index, 1));
    return;
  }
  for (const pile of [combat.drawPile, combat.discardPile]) {
    const slot = pile.findIndex(instance => instance.id === id);
    if (slot < 0) continue;
    check(combat.hand.length > 0, 'climb combat', 'missing opening hand');
    const [assist] = pile.splice(slot, 1, combat.hand.pop());
    combat.hand.unshift(assist);
    return;
  }
  check(false, 'climb combat', 'missing opening assist');
}

export function startClimbCombat(state, node, encounter, options = {}, record) {
  const setup = climbCombatSetup(state, node, encounter, options);
  const combat = startCombat(setup, record);
  if (options.assistDef) reserveAssist(combat, options.assistDef.id);
  return { kind: 'fight', world: node.world, r: node.r, entryHP: state.hp, startRng: setup.rng, combat };
}

export const carriedClimbHP = (entryHP, combat) => Math.min(entryHP, combat.player.hp);
