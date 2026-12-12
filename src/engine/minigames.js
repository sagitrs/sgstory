import { KILN_CUP_DUEL_V2, pantheonCupDuel } from './pantheon-cup-duel.js';
import { KILN_CUP_DUEL, kilnCupDuel } from './kiln-cup-duel.js';
import { FORGE_OVERHEAT, forgeOverheat } from './forge-overheat.js';
import { DWARVEN_VEIN_DIG, DWARVEN_VEIN_DIG_V2, dwarvenVeinDig } from './dwarven-vein-dig.js';
import { dwarvenSaboteurDuel } from './dwarven-saboteur-duel.js';
import { createRng } from './rng.js';

export const MINIGAMES = Object.freeze({ [FORGE_OVERHEAT]: forgeOverheat, [KILN_CUP_DUEL]: kilnCupDuel,
  [KILN_CUP_DUEL_V2]: pantheonCupDuel,
  [DWARVEN_VEIN_DIG]: dwarvenVeinDig, [DWARVEN_VEIN_DIG_V2]: dwarvenSaboteurDuel });
export const minigameArity = Object.freeze(Object.assign({ 'mg-start': 2, 'mg-claim': 2, 'mg-forfeit': 1 },
  ...Object.values(MINIGAMES).map(game => game.actions)));
export const isMinigameVerb = verb => Object.hasOwn(minigameArity, verb);
export const minigameRng = (gameId, { seed, source, r, col }, purpose) =>
  createRng(JSON.stringify([gameId, seed, source, r, col, purpose]));

// Only the public scene enters the run projection. Replaying accepted actions
// rebuilds the private state without storing it or exposing it in forecasts.
const games = new WeakMap();
function sceneFor(gameId, r, col, privateGame) {
  const view = MINIGAMES[gameId].publicView(privateGame);
  const scene = { kind: 'minigame', r, col, gameId, phase: view.phase, view };
  games.set(scene, privateGame);
  return scene;
}

export function openMinigame(gameId, context) {
  const kernel = MINIGAMES[gameId];
  // The cup kernel draws later rounds lazily. Keep its seed and event coordinates stable.
  if (gameId === KILN_CUP_DUEL_V2) context = { ...context };
  return sceneFor(gameId, context.r, context.col, kernel.deal({
    ...context, rng: purpose => minigameRng(gameId, context, purpose),
  }));
}

export function allowsMinigameAction(scene, action) {
  if (scene?.gameId === KILN_CUP_DUEL_V2) return games.has(scene) && pantheonCupDuel.allows(scene.view, action);
  const [verb, choice] = action;
  if (!games.has(scene) || !scene.view.legal.includes(verb)) return false;
  const kernel = MINIGAMES[scene.gameId];
  if (kernel.allows) return kernel.allows(scene.view, action);
  if (scene.view.choices) return scene.view.choices[verb]?.includes(choice) ?? (choice == null);
  return verb !== 'mg-claim' || choice === 'skip' || scene.view.upgrades.some(card => card.instanceId === choice);
}

export function playMinigame(scene, action, economyContext) {
  const { gameId, r, col } = scene;
  const kernel = MINIGAMES[gameId];
  const game = kernel.step(games.get(scene), action);
  if (game.phase !== 'terminal') return { scene: sceneFor(gameId, r, col, game) };
  const plan = kernel.settle(game, action[0] === 'mg-claim' ? action[1] : undefined, economyContext);
  return { plan: { ...plan, receipt: { gameId, r, col, ...plan.receipt } } };
}
