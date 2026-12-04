import { getCardDefinition } from '../../src/engine/effects.js';

// Drive real starter fights without modifying combat or RNG.
export function nextStarterAction({ combat }) {
  const live = combat.enemies.find(enemy => enemy.hp > 0);
  const options = combat.hand.map(card => ({ card, definition: getCardDefinition(combat, card) }))
    .filter(({ definition: d }) => d.cost !== null && d.cost <= combat.player.energy)
    .sort((a, b) => Number(b.definition.type === 'attack') - Number(a.definition.type === 'attack'));
  if (!options.length) return { type: 'END_TURN' };
  const { card, definition } = options[0];
  return { type: 'PLAY_CARD', cardInstanceId: card.id, targetId: definition.targetMode === 'self' ? 'player' : live.id };
}
