import { restoreRng } from './rng.js';
import { COMBAT_PHASES, check } from './types.js';
import {
  applyEffects, checkCombatOutcome, createEnemy, decayTimedDebuffs, drawCards, getCardDefinition,
  getEnemyIntent, inspectCardPlay, resolveCardPlay, tickEndOfTurnPowers, tickPoison,
} from './effects.js';

function fireHooks(combat, rng, name, record) {
  const copies = record && new Map();
  for (const modifier of combat.modifiers) {
    const effects = modifier.hooks?.[name] ?? [];
    if (!effects.length) continue;
    let source;
    if (record) {
      const copy = (copies.get(modifier.id) ?? 0) + 1;
      copies.set(modifier.id, copy);
      source = { kind: modifier.scope ? 'blessing' : 'relic', id: modifier.id,
        scope: modifier.scope ?? 'run', timing: name, copy };
    }
    applyEffects(combat, rng, effects, { record, source });
    if (combat.phase !== COMBAT_PHASES.PLAYER) return;
  }
}

function startPlayerTurn(combat, rng, record) {
  combat.turn++;
  const player = combat.player;
  // The first turn starts with Block and bonus Energy from combat-start hooks.
  if (combat.turn > 1 && !player.retainBlock) player.block = 0;
  player.energy = player.maxEnergy + (combat.turn === 1 ? player.energy : 0);
  tickPoison(combat, player, record);
  if (combat.phase !== COMBAT_PHASES.PLAYER) return;
  fireHooks(combat, rng, 'onTurnStart', record);
  if (combat.phase === COMBAT_PHASES.PLAYER) drawCards(combat, rng, player.drawPerTurn);
}

export function startCombat({ player, deck, cards, encounter, modifiers = [], rng: rngState }, record) {
  const rng = restoreRng(rngState);
  const combat = {
    phase: COMBAT_PHASES.PLAYER, turn: 0, rng: rng.serialize(),
    player: { ...player, id: 'player', block: 0, energy: 0, statuses: {}, retainBlock: false },
    enemies: [], nextEnemyId: 1, nextTempId: 1,
    hand: [], drawPile: rng.shuffle(structuredClone(deck)), discardPile: [], exhaustPile: [], powers: [],
    cards: structuredClone(cards), modifiers: structuredClone(modifiers), summons: structuredClone(encounter.summons ?? []),
  };
  const innate = instance => getCardDefinition(combat, instance).flags.innate;
  combat.drawPile = [...combat.drawPile.filter(innate), ...combat.drawPile.filter(instance => !innate(instance))];
  // Actors exist for combat-start effects; roll their first intents only after hooks.
  combat.enemies = encounter.enemies.map(def => createEnemy(combat, def, nullRng));
  fireHooks(combat, rng, 'onCombatStart', record);
  if (combat.phase === COMBAT_PHASES.PLAYER) {
    for (const enemy of combat.enemies) {
      if (enemy.hp > 0 && enemy.definition.randomStart) {
        enemy.intentIndex = rng.nextInt(0, enemy.definition.intents.length - 1);
      }
    }
    startPlayerTurn(combat, rng, record);
  }
  combat.rng = rng.serialize();
  return combat;
}

const nullRng = { nextInt: () => 0 };

export function playCard(state, cardInstanceId, targetId, record) {
  const { card, index, reason } = inspectCardPlay(state, cardInstanceId, targetId);
  check(reason === null, 'playCard', reason);
  return resolveCardPlay(structuredClone(state), card, index, targetId, undefined, record);
}

export function endTurn(state, record) {
  check(state.phase === COMBAT_PHASES.PLAYER, 'endTurn', 'not in player action phase');
  const combat = structuredClone(state);
  const rng = restoreRng(combat.rng);
  const { player } = combat;
  tickEndOfTurnPowers(player);
  fireHooks(combat, rng, 'onTurnEnd', record);
  // Fire only the cards in hand at this point, not cards drawn by their triggers.
  for (const instance of [...combat.hand]) {
    if (combat.phase !== COMBAT_PHASES.PLAYER) break;
    const { endTurnInHand } = getCardDefinition(combat, instance);
    if (endTurnInHand) applyEffects(combat, rng, endTurnInHand, { record, source: record && {
      kind: 'hand', id: instance.cardId, cardInstanceId: instance.id, timing: 'endTurnInHand',
    } });
  }
  if (combat.phase !== COMBAT_PHASES.PLAYER) {
    combat.rng = rng.serialize();
    return combat;
  }

  const retained = [];
  for (const instance of combat.hand) {
    const { flags } = getCardDefinition(combat, instance);
    if (flags.ethereal) combat.exhaustPile.push(instance);
    else if (flags.retain) retained.push(instance);
    else combat.discardPile.push(instance);
  }
  combat.hand = retained;
  decayTimedDebuffs(player);

  // Newly summoned enemies have an intent immediately, but wait until next turn to act.
  for (const enemy of [...combat.enemies]) {
    if (enemy.hp <= 0) continue;
    enemy.block = 0;
    tickPoison(combat, enemy);
    if (combat.phase !== COMBAT_PHASES.PLAYER) break;
    if (enemy.hp <= 0) continue;
    applyEffects(combat, rng, getEnemyIntent(enemy).effects, { actor: enemy, selected: [player], record,
      source: record && { kind: 'enemy', id: enemy.definition.id, enemyInstanceId: enemy.id } });
    if (checkCombatOutcome(combat)) break;
    if (enemy.hp <= 0) continue;
    tickEndOfTurnPowers(enemy);
    decayTimedDebuffs(enemy);
    enemy.intentIndex = (enemy.intentIndex + 1) % enemy.definition.intents.length;
  }
  if (combat.phase === COMBAT_PHASES.PLAYER) startPlayerTurn(combat, rng, record);
  combat.rng = rng.serialize();
  return combat;
}
