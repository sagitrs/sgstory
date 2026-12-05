import { deepFreeze } from '../engine/types.js';
import { EXPEDITION_WORLDS } from './expedition-defs.js';

export { CIPHER_STRIP, CLIMB_PACKS as ERA_PACKS, CLIMB_PRICES as ERA_PRICES, CLIMB_ROWS as ERA_ROWS,
  CLIMB_SERVICE_FIXTURES as ERA_ROW_FIXTURES, CLIMB_WORLDS as ERA_WORLDS, DELIVERY_GOODS, DRAFT_WEIGHTS,
  FIRST_KILN_PAY, LOCAL_FACTIONS, NORMAL_ROWS, STARTING_GOLD, TIERS, VICTORY_GOLD } from './climb-rules.js';

export const ERA_SCHEMA = 'worlds/5';
export const ERA_RULES = 'w5.0';
export const MAX_ERA_INPUTS = 1024;
export const isContestedEra = star => Number.isInteger(star) && star >= 1 && star <= 5;

const supply = ['two-hands', 'last-cart', 'two-aprons', 'hammer'];
export const ERA_DOORS = deepFreeze({
  kiln: {
    1: ['two-wanderers', 'last-manual', 'monument-of-patches', 'orphan-hearth'],
    2: ['trader', 'chief-tech', 'ironback-toll', 'ration-ticket'],
    3: ['researcher', 'patchwork-repairman', 'scavenger-in-the-rubble', 'watering-down-the-pot'],
    4: supply,
    5: supply,
  },
  marsh: ['second-passenger', 'two-timetables', 'mirror-practice', 'sunken-case'],
});
export const DISTRICT_ADDRESSES = Object.freeze(['central-lab', 'cold-anvil', 'junk-shop', 'smoking-canteen']);

// Both Marsh settlements offer the existing paid heal, with their own cast.
export function eraPeacefulSite(world, star) {
  if (world === 'kiln') return star === 6 ? EXPEDITION_WORLDS.kiln.settled.chaos : null;
  if (world !== 'marsh' || (star !== 0 && star !== 6)) return null;
  const { order, chaos } = EXPEDITION_WORLDS.marsh.settled;
  return star === 0 ? order : { targets: chaos.targets, service: order.service };
}
