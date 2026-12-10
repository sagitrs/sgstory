import { FORGE_OVERHEAT } from '../../src/engine/forge-overheat.js';
import { KILN_CUP_DUEL } from '../../src/engine/kiln-cup-duel.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { TAVERN_TABLES } from '../../src/worlds/tavern-tables.js';
import { cupPath } from './kiln-cup-duel.js';

export const forge = FORGE_OVERHEAT, cup = KILN_CUP_DUEL;
export const table = (gameId = forge, seed = 0, practiceJobId = 'warrior', id = seed + 1) =>
  ({ gameId, seed, practiceJobId, tableId: id.toString(16).padStart(32, '0'), practiceRules: 'starter/1', commands: [] });

export const advance = (state, ...commands) => commands.reduce(tavernRules.advance, state);
const coals = Array.from({ length: 4 }, () => ['mg-coal']);
export const forgeSeed = Array.from({ length: 100 }, (_, n) => n).find(seed => {
  const state = advance(tavernRules.open(null, table(forge, seed)), ...coals);
  return state.active && tavernRules.replay(state.active).scene.view.temperature === 21;
});
export const perfectForge = [['mg-peek'], ...coals, ['mg-take-out']];

export function cupContext(seed, job) {
  const descriptor = TAVERN_TABLES.find(entry => entry.gameId === cup);
  return { ...descriptor.practiceContext(job), seed, source: `tavern/${descriptor.printingId}`, r: 1, col: 0 };
}

export function duel(seed, outcome, job = 'warrior') {
  return cupPath(cupContext(seed, job), game => game.outcome === outcome);
}

export const cupSeed = Array.from({ length: 30 }, (_, n) => n).find(seed =>
  seed !== forgeSeed && tavernRules.replay(table(cup, seed, 'rogue')).scene.view.choices['mg-trick'].includes('nose'));
export const cupWin = duel(cupSeed, 'win', 'rogue');
export const cupFailSeed = Array.from({ length: 5 }, (_, n) => n).find(n => n !== cupSeed);
export const cupFail = duel(cupFailSeed, 'passout', 'rogue');
