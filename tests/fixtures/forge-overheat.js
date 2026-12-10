import { FORGE_OVERHEAT } from '../../src/engine/forge-overheat.js';
import { minigameRng } from '../../src/engine/minigames.js';
import { quoteReturn, towerReachable } from '../../src/engine/tower-run.js';
import { resolveTravelerVerb, travelerTowerView } from '../../src/engine/traveler-run.js';
import { MINIGAME_PRINTINGS } from '../../src/worlds/minigame-printings.js';
import { act, embark, start, step, until } from './traveler-policy.js';
import { policy } from './tower-policy.js';

export const printing = MINIGAME_PRINTINGS[0].id;
export const instantPool = Object.freeze({ normal: [], elite: [], event: [printing], boss: [] });
export const charcoal = (seed, source = printing, r = 1, col = 0) =>
  minigameRng(FORGE_OVERHEAT, { seed, source, r, col }, 'charcoal').shuffle([2, 3, 4, 5, 6, 7]);
export const decisionSeed = Array.from({ length: 720 }, (_, i) => i)
  .find(seed => charcoal(seed).slice(4).join() === '5,6');
export const gameAction = (state, verb, entity = null) => {
  const { command, reasonKey } = resolveTravelerVerb(state, verb, entity);
  if (!command) throw new Error(reasonKey);
  return step(state, command);
};
export const recallCommand = state => {
  const { legId, reason } = quoteReturn(travelerTowerView(state));
  return { type: 'RETURN', confirmed: true, legId, reason };
};
export function crownDoor(deliver = true, seed = 0) {
  const load = state => ({ principal: Math.min(state.base.treasury, 100) });
  let state = start(seed);
  for (const depth of ['tower:21', 'tower:22']) {
    state = embark(state, load(state), depth);
    for (let i = 0; state.activeLeg && i < 2000; i++) state = step(state, policy(travelerTowerView(state), { deliver, shop: false }));
  }
  state = until(embark(state, load(state), 'tower:23'), state => towerReachable(travelerTowerView(state))[0]?.r === 6);
  const { routeId } = state.activeLeg;
  const col = minigameRng(FORGE_OVERHEAT, { seed, source: routeId, r: 6, col: 0 }, 'door').nextInt(0, 1);
  return { map: state, door: act(state, 'select-node', towerReachable(travelerTowerView(state))[col].id), col };
}
