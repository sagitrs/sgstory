import { readFileSync } from 'node:fs';
import { getCardDefinition } from '../../src/engine/effects.js';

// Captured from ba328358 (K1) after winning the robbery and claiming spoils.
// The wrapper uses a fixed valid nonce so this fixture is stable.
const legacySnapshot = '{"schema":"kiln/1","routeRevision":1,"contractId":"k1-saved-spoils","revision":19,"seed":"73","rng":{"state":946641962},"heroId":"warrior","visit":1,"location":"forge-exchange","phase":"exchange","player":{"hp":66,"maxHp":80,"gold":111},"deck":[{"id":"card-1","cardId":"strike","upgraded":false},{"id":"card-2","cardId":"strike","upgraded":false},{"id":"card-3","cardId":"strike","upgraded":false},{"id":"card-4","cardId":"strike","upgraded":false},{"id":"card-5","cardId":"strike","upgraded":false},{"id":"card-6","cardId":"defend","upgraded":false},{"id":"card-7","cardId":"defend","upgraded":false},{"id":"card-8","cardId":"defend","upgraded":false},{"id":"card-9","cardId":"defend","upgraded":false},{"id":"card-10","cardId":"breaching-blow","upgraded":false},{"id":"card-11","cardId":"sealed-forge-core","upgraded":false}],"nextCardId":12,"relics":[],"side":"visitor","forgeOutlaw":true,"colossus":"active","entities":{"merchant":"withdrawn","runesmith":"present","hearth-guard":"withdrawn"},"commissionUsed":false,"cargo":{"status":"carried","instanceId":"card-11"},"battles":1,"combat":null,"encounterOrigin":"exchange-robbery","pendingReward":null,"receipt":null}';
export const legacyKilnExchange = JSON.stringify({ revision: '1-2-3-4', snapshot: legacySnapshot });

export const legacyKilnSnapshot = name =>
  readFileSync(new URL(`./kiln-legacy/${name}.json`, import.meta.url), 'utf8').trim();
export const legacyKilnSave = name => JSON.stringify({ revision: '1-2-3-4', snapshot: legacyKilnSnapshot(name) });

// Drive real starter fights without modifying combat or RNG.
export function nextStarterAction({ combat }) {
  const live = combat.enemies.find(enemy => enemy.hp > 0);
  const options = combat.hand.map(card => ({ card, definition: getCardDefinition(combat, card) }))
    .filter(({ definition: d }) => d.cost !== null && d.cost <= combat.player.energy)
    .sort((a, b) => Number(b.definition.type === 'attack') - Number(a.definition.type === 'attack'));
  if (!options.length) return { type: 'END_TURN' };
  const { card, definition } = options[0];
  return { type: 'PLAY_CARD', cardInstanceId: card.id,
    targetId: definition.targetMode === 'self' ? 'player' : definition.targetMode === 'single-enemy' ? live.id : null };
}
