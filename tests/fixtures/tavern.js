import { FORGE_OVERHEAT } from '../../src/engine/forge-overheat.js';
import { KILN_CUP_DUEL_V2 } from '../../src/engine/pantheon-cup-duel.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { cupCommands, cupReplay, trialSeeds } from './pantheon-cup.js';

export const forge = FORGE_OVERHEAT, cup = KILN_CUP_DUEL_V2;
export const table = (gameId = forge, seed = 0, practiceJobId = 'warrior', id = seed + 1) =>
  ({ gameId, seed, practiceJobId, tableId: id.toString(16).padStart(32, '0'), practiceRules: 'starter/1', commands: [] });

export const advance = (state, ...commands) => commands.reduce(tavernRules.advance, state);
const coals = Array.from({ length: 4 }, () => ['mg-coal']);
export const forgeSeed = Array.from({ length: 100 }, (_, n) => n).find(seed => {
  const state = advance(tavernRules.open(null, table(forge, seed)), ...coals);
  return state.active && tavernRules.replay(state.active).scene.view.temperature === 21;
});
export const perfectForge = [['mg-peek'], ...coals, ['mg-take-out']];

export const readCup = { seed: 14, commands: cupCommands('A A L C20') };
export const openCup = ({ seed, commands = [] }, prior = null, job = 'warrior') =>
  advance(tavernRules.open(prior, table(cup, seed, job)), ...commands);

export function finishCup(prior, seed, job = 'warrior') {
  const xpStart = prior?.ledger[cup].toleranceXP ?? 0;
  return openCup({ seed, commands: cupReplay({ seed, xpStart, job }, true).commands }, prior, job);
}

export const trainedCup = () => trialSeeds.reduce((prior, seed) => finishCup(prior, seed), null);
