import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { createRun, createRunReceipt, dispatch, getRunCardDefinitions } from '../../src/engine/run.js';
import { isAltarCard } from '../../src/engine/types.js';
import { getReachableNodeIds } from '../../src/engine/topology.js';
import { createDefaultWorldRegistry, getWorldPack } from '../../src/worlds/index.js';

/**
 * A bot is { id, name, description, heroIds, chooseAction(state, ctx) }.
 * chooseAction is synchronous and returns an engine action (or null if stuck).
 * Treat the run snapshot and ctx.cardDefinitions as read-only. ctx.memory is
 * private to this episode: keep plans/model state there, not on the bot object.
 * Use the seed (or your own seeded RNG) rather than wall time for decisions.
 */
const registry = createDefaultWorldRegistry();
const fightTypes = new Set(['combat', 'elite', 'boss']);
const counts = () => Object.create(null);
const increment = (counter, id) => { counter[id] = (counter[id] ?? 0) + 1; };

export function runEpisode({ seed, heroId, bot, maxActions = 1200 }) {
  const started = performance.now();
  const cards = { offered: counts(), picked: counts(), pickedFromOffers: counts(), inFinalDeck: [], played: counts(), wonWithCard: [] };
  const encounters = [];
  const deckOrigins = { starter: 0, class: 0, world: { 21: 0, 22: 0, 23: 0 } };
  let state, fight, definitions, error;
  let outcome = 'softlock', actionsTaken = 0, lowestHpRatio = 1, returnedToBase = false;

  function step(action) {
    const before = state;
    state = dispatch(before, action);
    actionsTaken++;
    lowestHpRatio = Math.min(lowestHpRatio, state.player.hp / state.player.maxHp);
    if (before.phase === 'combat' && action.type === 'PLAY_CARD') {
      increment(cards.played, before.combat.hand.find(card => card.id === action.cardInstanceId).cardId);
    }
    if (state.nextCardId !== before.nextCardId) {
      const existing = new Set(before.deck.map(card => card.id));
      for (const card of state.deck) {
        if (existing.has(card.id)) continue;
        increment(cards.picked, card.cardId);
        if (before.phase === 'reward' || before.phase === 'shop') increment(cards.pickedFromOffers, card.cardId);
      }
    }
    // Engine scenes are cloned by dispatch, so identity is not a visit key.
    if (state.phase !== before.phase || state.path.length !== before.path.length) {
      if (state.phase === 'reward') for (const id of state.scene.cardIds) increment(cards.offered, id);
      if (state.phase === 'shop') for (const { id } of state.scene.cards) increment(cards.offered, id);
    }

    const node = state.path.at(-1);
    if (state.path.length !== before.path.length && fightTypes.has(node?.type)) {
      const pool = getWorldPack(state.registry, node.floor).pools.enemies[node.type === 'combat' ? 'normal' : node.type];
      const { id, name } = pool.find(def => def.id === node.contentId);
      const record = { encounterId: id, encounterName: name, nodeType: node.type, floor: node.floor,
        hpLost: 0, turns: 0, diedHere: false, won: false };
      fight = { record, startHp: before.player.hp };
      encounters.push(record);
    }
    if (fight) {
      const { record, startHp } = fight;
      record.hpLost = Math.max(0, startHp - state.player.hp);
      record.turns = state.combat?.turn ?? record.turns;
      if (state.phase !== 'combat') {
        record.won = state.phase === 'reward';
        record.diedHere = state.phase === 'defeat';
        fight = null;
      }
    }
  }

  try {
    state = createRun({ seed, heroId, registry });
    if (!bot.heroIds.includes(heroId)) throw new TypeError(`${bot.id} does not support ${heroId}`);
    if (!Number.isSafeInteger(maxActions) || maxActions < 1) throw new TypeError('maxActions must be a positive integer');
    definitions = new Map(getRunCardDefinitions(state.registry, heroId).map(def => [def.id, def]));
    const ctx = { seed, heroId, cardDefinitions: definitions, memory: Object.create(null) };
    step({ type: 'EMBARK', heroId, nodeId: getReachableNodeIds(state.graph, null)[0] });
    while (actionsTaken < maxActions && state.phase !== 'victory' && state.phase !== 'defeat') {
      const action = bot.chooseAction(state, ctx);
      if (action == null) break;
      step(action);
    }
    if (state.phase === 'victory' || state.phase === 'defeat') {
      outcome = state.phase;
      // Keep the terminal dungeon snapshot: a fresh base run resets HP/deck/floor.
      const base = dispatch(state, { type: 'RETURN_TO_BASE' });
      returnedToBase = isDeepStrictEqual(base, { ...createRun({ seed, heroId, registry }), lastReceipt: createRunReceipt(state) });
      actionsTaken++;
    }
  } catch (cause) {
    outcome = 'crash';
    error = cause instanceof Error ? cause.message : String(cause);
  }

  for (const { cardId } of state?.deck ?? []) {
    const def = definitions?.get(cardId);
    if (def?.pool === 'starter' || def?.pool === 'class') deckOrigins[def.pool]++;
    if (def?.pool === 'world' && !isAltarCard(def)) increment(deckOrigins.world, def.floor);
  }
  cards.inFinalDeck = [...new Set(state?.deck.map(card => card.cardId))].sort();
  if (outcome === 'victory') cards.wonWithCard = [...cards.inFinalDeck];
  return { seed, heroId, botId: bot?.id, outcome, ...(error === undefined ? {} : { error }),
    finalFloor: state?.floor ?? null, finalHp: state?.player.hp ?? null, maxHp: state?.player.maxHp ?? null,
    lowestHpRatio, battlesWon: state?.battlesWon ?? 0, totalTurns: encounters.reduce((sum, fight) => sum + fight.turns, 0),
    actionsTaken, elapsedMs: performance.now() - started, returnedToBase, encounters, cards, deckOrigins };
}
