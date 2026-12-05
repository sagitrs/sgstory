import { deepFreeze } from '../engine/types.js';
import { EXPEDITION_WORLDS } from './expedition-defs.js';
import { ERA_EVENTS } from '../engine/world-era-events.js';

export { ERA_EVENTS };

export { CIPHER_STRIP, CLIMB_PACKS as ERA_PACKS, CLIMB_PRICES as ERA_PRICES, CLIMB_ROWS as ERA_ROWS,
  CLIMB_SERVICE_FIXTURES as ERA_ROW_FIXTURES, CLIMB_WORLDS as ERA_WORLDS, DELIVERY_GOODS, DRAFT_WEIGHTS,
  FIRST_KILN_PAY, LOCAL_FACTIONS, NORMAL_ROWS, STARTING_GOLD, TIERS, VICTORY_GOLD } from './climb-rules.js';

export const ERA_SCHEMA = 'worlds/5';
export const ERA_RULES = 'w5.0';
export const MAX_ERA_INPUTS = 1024;
export const isContestedEra = star => Number.isInteger(star) && star >= 1 && star <= 5;

const ids = events => events.map(event => event.id);
export const ERA_DOORS = deepFreeze({
  kiln: Object.fromEntries([1, 2, 3, 4, 5].map(star => [star, ids(ERA_EVENTS.kiln[star])])),
  marsh: ids(ERA_EVENTS.marsh),
});
export const DISTRICT_ADDRESSES = Object.freeze(ids(ERA_EVENTS.kiln[0]));

// Both Marsh settlements offer the existing paid heal, with their own cast.
export function eraPeacefulSite(world, star) {
  if (world === 'kiln') return star === 6 ? EXPEDITION_WORLDS.kiln.settled.chaos : null;
  if (world !== 'marsh' || (star !== 0 && star !== 6)) return null;
  const { order, chaos } = EXPEDITION_WORLDS.marsh.settled;
  return star === 0 ? order : { targets: chaos.targets, service: order.service };
}
