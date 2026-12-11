import { DWARVEN_VEIN_DIG_V2 as gameId, SABOTEUR_MINE_GOALS as goals, tunnelOrientations } from '../../src/engine/dwarven-vein-dig.js';
import { dwarvenSaboteurDuel as kernel, mineRouteValue } from '../../src/engine/dwarven-saboteur-duel.js';
import { minigameRng } from '../../src/engine/minigames.js';
import { SABOTEUR_DIG_PRINTING as printing } from '../../src/worlds/minigame-printings.js';

const x = c => c % 6;
const y = c => Math.floor(c / 6);
const center = c => Math.abs(y(c) - 1);
const offsets = [-6, 1, 6, -1];
const discardScores = { survey: 3, blast: 2, straight: 1, bend: 0, tee: -1, cross: -2 };
const straightScores = { straight: 10, bend: 5, tee: 0, cross: -1 };
const tacticalScores = { 'gold-vein': 1200, 'minor-ore': 600, 'cave-in': -10000 };
export function saboteurDeal(seed, source = printing, r = 1, col = 0) {
  return kernel.deal({ rng: purpose => minigameRng(gameId, { seed, source, r, col }, purpose) });
}

export function chooseMiningAction(view, strategy) {
  const straight = strategy === 'straight';
  const board = view.cells.map(cell => cell.kind === 'entrance' ? 2 : cell.kind === 'goal' ? 8 : cell.mask ?? 0);
  const facts = Object.fromEntries(goals.map(goal => [goal, view.cells[goal].vein]));
  const known = Object.values(facts), knowsGold = known.includes('gold-vein');
  const current = mineRouteValue(board, facts);
  const anchor = [...current.connected].sort((a, b) => (10 * x(b) - center(b)) - (10 * x(a) - center(a)) || a - b)[0];
  const nearest = goals.filter(goal => !facts[goal]).sort((a, b) => current.distances[goals.indexOf(a)] - current.distances[goals.indexOf(b)])[0];
  const remaining = view.remaining + view.hand.filter(Boolean).length;
  let best, bestScore = -Infinity;
  function consider(command, score) {
    if (score > bestScore) { best = command; bestScore = score; }
  }

  for (const [slot, card] of view.hand.entries()) {
    if (!card) continue;
    if (card === 'survey') {
      if (nearest !== undefined && (!knowsGold || strategy === 'early')) {
        const dist = current.distances[goals.indexOf(nearest)];
        const score = straight ? (dist === 1 ? 2100 : -850) :
          (strategy === 'early' || dist === 1 || (dist === 2 && view.saboteur.faceUp !== 'rockfall') ? 1000 : -300);
        consider(['mg-survey', slot, nearest], score);
      }
    } else {
      const masks = tunnelOrientations(card);
      const targets = view.targets[slot];
      const squares = [...new Set(targets.flat())].sort((a, b) => a - b);
      for (const cell of squares) {
        for (const [rot, list] of targets.entries()) {
          if (!list.includes(cell)) continue;
          const mask = masks[rot];
          const blast = card === 'blast';
          if (blast && view.cells[cell].kind !== 'dead-end') continue;
          if (straight && !blast && !offsets.some((offset, i) =>
            anchor + offset === cell && (board[anchor] & (1 << i)) && (mask & (1 << ((i + 2) % 4))))) continue;
          const candidate = [...board];
          candidate[cell] = blast ? 0 : mask;
          const after = mineRouteValue(candidate, facts);
          const hit = goals.find(goal => after.connected.has(goal));
          let score;
          if (straight) {
            score = blast ? 220 + 15 * x(cell) - 15 * center(cell) :
              100 * x(cell) - 40 * center(cell) + (mask & 2 ? 15 : 0) + straightScores[card] +
              (hit === undefined ? 0 : facts[hit] === 'cave-in' ? -5000 : 1500);
          } else if (hit !== undefined) {
            score = tacticalScores[facts[hit]] ?? (known.includes('cave-in') ? 900 : knowsGold ? 130 : 430);
          } else {
            score = after.value / 16 + 1.7 * after.frontier + 2 * after.east +
              (blast ? 2 : card === 'tee' ? 4 : card === 'cross' ? 6 : 0);
          }
          consider(blast ? ['mg-blast', slot, cell] : ['mg-place', slot, cell, rot], score);
        }
      }
    }
    consider(['mg-discard', slot], -1000 + discardScores[card]);
  }
  const reacted = view.last?.reacted && view.saboteur.recap.at(-1)?.cell !== undefined;
  if (view.cashoutGold && ((remaining <= 3 &&
      current.distances.every((dist, i) => facts[goals[i]] === 'cave-in' || dist >= remaining)) || (reacted && bestScore < 0))) {
    return ['mg-cashout'];
  }
  return best;
}

export function simulateMining(seed, strategy, source = printing) {
  let game = saboteurDeal(seed, source);
  const commands = [];
  while (game.phase === 'play') {
    const action = chooseMiningAction(kernel.publicView(game), strategy);
    commands.push(action);
    game = kernel.step(game, action);
  }
  const receipt = kernel.settle(game).receipt;
  return { commands, ...receipt };
}
