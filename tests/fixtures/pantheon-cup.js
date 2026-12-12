import { allowsMinigameAction, openMinigame, playMinigame } from '../../src/engine/minigames.js';
import { KILN_CUP_DUEL_V2 as gameId } from '../../src/engine/pantheon-cup-duel.js';
import { PANTHEON_CUP_PRINTING as printing } from '../../src/worlds/minigame-printings.js';
import { getTravelerJob } from '../../src/worlds/traveler-jobs.js';

export function cupCommands(prefix) {
  return prefix.trim().split(/\s+/).flatMap(token => {
    if (token === 'A') return cupCommands('L T0');
    if (token === 'L') return [['mg-cup-lock']];
    if (token === 'R') return [['mg-cup-reroll']];
    if (/^T[012]$/.test(token)) return [['mg-cup-take', token[1]]];
    if (/^C[0-4][012x]$/.test(token)) return [['mg-cup-card', token[1] + '-' + token[2]]];
    throw new Error('Unknown Pantheon fixture token ' + token);
  });
}

export const trialSeeds = [0, 1, 2, 3, 4, 5];
export const trialXP = [18, 33, 50, 67, 85, 100];
export const trial = { seed: 57, xpStart: 100, commands: cupCommands('A A A A A L') };
export const printedDouble = { seed: 499, xpStart: 0, commands: cupCommands('A A L C0x T0 A R L C0x C12 C0x') };
// Round 3 Seal reserves the Chariot in slot 2. The printed C0x is illegal.
export const double = { ...printedDouble, commands: cupCommands('A A L C2x T0 A R L C0x C12 C0x') };
export const claim = { ...double, commands: [...double.commands, ...cupCommands('T2')] };
export const read = { seed: 3, host: 'sandbox', xpStart: 0, commands: cupCommands('A A A L C20') };
export const resultRounds = [7, 4, 4, 5, 4, 5, 5, 8];
export const resultXP = [14, 21, 38, 55, 66, 84, 91, 100];

export function cupContext({ seed, xpStart = 0, host = 'tavern', job = 'warrior', serial = 1,
  source = host === 'camp' ? 'camp/pantheon/' + serial : host === 'sandbox' ? printing : 'tavern/' + printing,
  classCards = getTravelerJob(job).jobCards }) {
  return { seed, host, xpStart, source, classCards, r: 1, col: 0 };
}

// Replay through the registered kernel. Return the exact journal for host-level fixtures.
export function cupReplay(options, finish = false) {
  const context = cupContext(options), commands = [];
  let result = { scene: openMinigame(gameId, context) };
  function submit(action) {
    if (commands.length >= 45 || !allowsMinigameAction(result.scene, action)) throw new Error('Invalid fixture command');
    result = playMinigame(result.scene, action, context);
    commands.push(action);
  }
  for (const action of options.commands ?? []) submit(action);
  while (finish && result.scene) {
    if (result.scene.phase === 'claim') submit(['mg-claim', 'gold']);
    else for (const action of cupCommands('A')) submit(action);
  }
  return { ...result, commands };
}
