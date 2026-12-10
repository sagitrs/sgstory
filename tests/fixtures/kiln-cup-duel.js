import { createSandboxRun } from '../../src/engine/custom-run.js';
import { KILN_CUP_DUEL, kilnCupDuel } from '../../src/engine/kiln-cup-duel.js';
import { minigameRng } from '../../src/engine/minigames.js';
import { towerReachable } from '../../src/engine/tower-run.js';
import { travelerTowerView } from '../../src/engine/traveler-run.js';
import { getHeroClass } from '../../src/worlds/heroes.js';
import { act, embark, start, until } from './traveler-policy.js';

export const printing = 'minigame/kiln-cup-duel/v1';
export const instantPool = Object.freeze({ normal: [], elite: [], event: [printing], boss: [] });
export const instant = (seed, config) => createSandboxRun({ seed, pool: instantPool, ...config }, { instantPlaytest: true });
export const customContext = seed => ({ seed, source: printing, r: 1, col: 0, classCards: getHeroClass('warrior').classCards });

export function mouthDoor(seed = 3, job = 'warrior') {
  const map = until(embark(start(seed, job), { principal: 50 }), state =>
    towerReachable(travelerTowerView(state))[0]?.r === 6);
  const source = map.activeLeg.routeId;
  const col = minigameRng(KILN_CUP_DUEL, { seed, source, r: 6, col: 0 }, 'door').nextInt(0, 1);
  const door = act(map, 'select-node', towerReachable(travelerTowerView(map))[col].id);
  return { map, door, col, context: { seed, source, r: 6, col } };
}

export function cupDeal(context) {
  return kilnCupDuel.deal({ ...context, rng: purpose => minigameRng(KILN_CUP_DUEL, context, purpose) });
}

export function cupPath(context, goal) {
  const seen = new Set();
  const pending = [[cupDeal(context), []]];
  while (pending.length) {
    const [game, path] = pending.shift();
    const view = kilnCupDuel.publicView(game);
    if (goal(game, view)) return path;
    if (game.phase !== 'play') continue;
    const key = JSON.stringify([game.round, game.queue.length, game.seats, game.peek, game.usedTrick]);
    if (seen.has(key)) continue;
    seen.add(key);
    const actions = [...view.choices['mg-trick'].map(trick => ['mg-trick', trick]),
      ['mg-drink', 'self'], ['mg-drink', 'keeper']];
    for (const action of actions) pending.push([kilnCupDuel.step(game, action), [...path, action]]);
  }
  throw new Error('duel fixture goal is unreachable');
}
