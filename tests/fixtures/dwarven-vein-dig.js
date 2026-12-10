import { createSandboxRun } from '../../src/engine/custom-run.js';
import { DWARVEN_VEIN_DIG, dwarvenVeinDig } from '../../src/engine/dwarven-vein-dig.js';
import { minigameRng } from '../../src/engine/minigames.js';
import { towerReachable } from '../../src/engine/tower-run.js';
import { travelerTowerView } from '../../src/engine/traveler-run.js';
import { policy } from './tower-policy.js';
import { act, embark, start, step, until } from './traveler-policy.js';

export const printing = 'minigame/dwarven-vein-dig/v1';
export const instantPool = Object.freeze({ normal: [], elite: [], event: [printing], boss: [] });
export const instant = (seed, config) => createSandboxRun({ seed, pool: instantPool, ...config }, { instantPlaytest: true });
export const middle = [6, 7, 8].map(cell => ['mg-place', 0, cell, 0]);

export function mineDeal(seed, source = printing) {
  const context = { seed, source, r: 1, col: 0 };
  return dwarvenVeinDig.deal({ rng: purpose => minigameRng(DWARVEN_VEIN_DIG, context, purpose) });
}

export function bellyDoor(deliver = true, seed = 0) {
  let state = embark(start(seed), { principal: 50 });
  for (let i = 0; state.activeLeg && i < 2000; i++) state = step(state, policy(travelerTowerView(state), { deliver, shop: false }));
  const map = until(embark(state, { principal: Math.min(state.base.treasury, 100) }, 'tower:22'), s =>
    towerReachable(travelerTowerView(s))[0]?.r === 6);
  const nodes = towerReachable(travelerTowerView(map));
  const col = minigameRng(DWARVEN_VEIN_DIG, { seed, source: map.activeLeg.routeId, r: 6, col: 0 }, 'door').nextInt(0, 1);
  return { map, door: act(map, 'select-node', nodes[col].id), otherDoor: act(map, 'select-node', nodes[1 - col].id), col };
}

export function pathToTool(initial, tool, protectedSlots = [0]) {
  const path = [];
  let game = initial;
  while (!game.hand.includes(tool) && game.deck.length) {
    const slot = game.hand.findIndex((card, slot) => card && !protectedSlots.includes(slot));
    const action = ['mg-discard', slot];
    path.push(action);
    game = dwarvenVeinDig.step(game, action);
  }
  const slot = game.hand.indexOf(tool);
  if (slot < 0) throw new Error(`Fixture could not draw ${tool}`);
  return { game, path, slot };
}
