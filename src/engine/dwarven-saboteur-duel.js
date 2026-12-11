import {
  DWARVEN_VEIN_DIG_V2, dwarvenVeinDig, isSaboteurDigCell,
  SABOTEUR_MINE_GOALS as goals, SABOTEUR_MINE_HUB as hub, SABOTEUR_MINE_WIDTH as width,
  tunnelOrientations, validDigCommand,
} from './dwarven-vein-dig.js';

export const SABOTEUR_MINE_ENTRANCE = 6;
const entrance = SABOTEUR_MINE_ENTRANCE;
const cells = Array.from({ length: 24 }, (_, cell) => cell);
const work = cells.filter(isSaboteurDigCell);
const col = cell => cell % width;
const ports = [1, 2, 4, 8];
const edges = cells.map(cell => [
  cell >= width ? cell - width : null,
  col(cell) < width - 1 ? cell + 1 : null,
  cell + width < cells.length ? cell + width : null,
  col(cell) > 0 ? cell - 1 : null,
].flatMap((neighbor, i) => neighbor === null ? [] : [{ neighbor, port: ports[i], opposite: ports[(i + 2) % 4] }]));

const veins = ['gold-vein', 'minor-ore', 'cave-in'];
const enemyCards = ['dead-end', 'dead-end', 'dead-end', 'rockfall', 'rockfall', 'stumble'];
const isPlug = mask => ports.includes(mask);
function connectedCells(board) {
  const queue = [entrance];
  const seen = new Set(queue);
  for (const cell of queue) {
    if (goals.includes(cell)) continue;
    for (const { neighbor, port, opposite } of edges[cell]) {
      const conducts = neighbor === hub || goals.includes(neighbor) || !isPlug(board[neighbor]);
      if (!seen.has(neighbor) && conducts && (board[cell] & port) && (board[neighbor] & opposite)) {
        seen.add(neighbor);
        queue.push(neighbor);
      }
    }
  }
  return seen;
}

function fits(board, connected, cell, mask) {
  if (board[cell]) return false;
  let attached = false;
  for (const { neighbor, port, opposite } of edges[cell]) {
    const open = Boolean(mask & port);
    const mutual = Boolean(board[neighbor] & opposite);
    if ((neighbor === hub || isSaboteurDigCell(neighbor)) && board[neighbor] && open !== mutual) return false;
    if (open && mutual && connected.has(neighbor)) attached = true;
  }
  return attached;
}

const weights = { 'gold-vein': 6, 'minor-ore': 2, 'cave-in': 0 };
export function mineRouteValue(board, goalFacts, connected = connectedCells(board)) {
  const frontier = new Set();
  let east = 0, depth = 0;
  for (const cell of connected) {
    if (goals.includes(cell)) continue;
    depth = Math.max(depth, col(cell));
    for (const { neighbor, port } of edges[cell]) {
      if (!isSaboteurDigCell(neighbor) || board[neighbor] || !(board[cell] & port)) continue;
      frontier.add(neighbor);
      if (port === 2) east++;
    }
  }
  const distance = Array(cells.length).fill(9);
  const queue = [...frontier];
  for (const cell of queue) distance[cell] = 1;
  for (const cell of queue) {
    if (distance[cell] >= 8) continue;
    for (const { neighbor } of edges[cell]) {
      if (!isSaboteurDigCell(neighbor) || board[neighbor] || distance[neighbor] !== 9) continue;
      distance[neighbor] = distance[cell] + 1;
      queue.push(neighbor);
    }
  }
  const distances = goals.map(goal => connected.has(goal) ? 0 : distance[goal - 1]);
  const potential = goals.reduce((sum, goal, i) =>
    sum + (weights[goalFacts[goal]] ?? 2) * Math.max(0, 6 - distances[i]) ** 2, 0);
  return { value: 16 * potential + 3 * east + 2 * frontier.size + depth,
    east, frontier: frontier.size, depth, distances, connected };
}

// Board masks and goal facts are public. Candidate order also implements the tie break.
export function chooseSabotage(publicBoard, publicGoalFacts, faceUpCard, freshCell) {
  if (faceUpCard === 'stumble') return { card: faceUpCard, reason: 'stumble' };
  if (faceUpCard !== 'dead-end' && faceUpCard !== 'rockfall') return null;
  const connected = connectedCells(publicBoard);
  let best = { card: faceUpCard, reason: 'no-target' }, bestValue = Infinity;
  for (const cell of work) {
    const rotations = faceUpCard === 'rockfall' ?
      (cell !== freshCell && connected.has(cell) ? [null] : []) :
      ports.flatMap((mask, rot) => fits(publicBoard, connected, cell, mask) ? [rot] : []);
    for (const rot of rotations) {
      const board = [...publicBoard];
      board[cell] = rot === null ? 0 : ports[rot];
      const { value } = mineRouteValue(board, publicGoalFacts);
      if (value >= bestValue) continue;
      bestValue = value;
      best = rot === null ? { card: faceUpCard, cell } : { card: faceUpCard, cell, rot };
    }
  }
  return best;
}

function publicGoalFacts(game) {
  const facts = Object.fromEntries(game.revealed.map(goal => [goal, game.veins[goals.indexOf(goal)]]));
  if (game.revealed.length === 2) facts[goals.find(goal => !Object.hasOwn(facts, goal))] =
    veins.find(vein => !Object.values(facts).includes(vein));
  return facts;
}

function deal({ rng }) {
  const board = Array(cells.length).fill(0);
  board[entrance] = 2;
  board[hub] = 15;
  for (const goal of goals) board[goal] = 8;
  const [faceUp, ...enemyDeck] = rng('saboteur/deck').shuffle(enemyCards);
  return {
    board, veins: rng('veins').shuffle(veins), revealed: [], hand: ['tee', 'straight', 'survey'],
    deck: ['blast', ...rng('miners/tail').shuffle(['straight', 'bend', 'bend', 'tee', 'tee', 'cross', 'survey', 'blast'])],
    faceUp, enemyDeck, recap: [], phase: 'play', last: null,
  };
}

const cardVerb = card => card === 'survey' ? 'mg-survey' : card === 'blast' ? 'mg-blast' : 'mg-place';
const cashGold = connected => work.some(cell => connected.has(cell) && col(cell) >= 2) ? 4 : 0;
function publicView(game) {
  const connected = connectedCells(game.board);
  const facts = publicGoalFacts(game);
  const targets = game.hand.map(card => {
    if (card === 'survey') return [goals.filter(goal => !Object.hasOwn(facts, goal))];
    if (card === 'blast') return [work.filter(cell => game.board[cell])];
    return tunnelOrientations(card).map(mask => work.filter(cell => fits(game.board, connected, cell, mask)));
  });
  const legal = game.phase !== 'play' ? [] : ['mg-cashout', 'mg-forfeit', 'mg-discard',
    ...new Set(game.hand.flatMap((card, slot) => targets[slot].some(list => list.length) ? [cardVerb(card)] : []))];
  const remaining = { 'dead-end': 0, rockfall: 0, stumble: 0 };
  for (const card of game.enemyDeck) remaining[card]++;
  return {
    phase: game.phase, hand: [...game.hand], remaining: game.deck.length, targets, legal,
    cashoutGold: cashGold(connected), saboteur: { faceUp: game.faceUp, remaining, recap: game.recap.map(entry => ({ ...entry })) },
    cells: cells.map(cell => {
      if (cell === entrance) return { kind: 'entrance' };
      if (cell === hub) return { kind: 'hub', mask: 15, connected: true };
      if (goals.includes(cell)) return { kind: 'goal', vein: facts[cell] ?? null,
        deduced: Object.hasOwn(facts, cell) && !game.revealed.includes(cell) };
      if (!isSaboteurDigCell(cell)) return { kind: 'bedrock' };
      const mask = game.board[cell];
      if (isPlug(mask)) return { kind: 'dead-end', mask };
      return mask ? { kind: 'tunnel', mask, connected: connected.has(cell) } : { kind: 'empty' };
    }),
    last: game.last && { ...game.last },
  };
}

function allows(view, command) {
  const [verb, slot, cell, rot = 0] = command;
  if (!view.legal.includes(verb)) return false;
  if (verb === 'mg-forfeit') return command.length === 1;
  if (!validDigCommand(command, DWARVEN_VEIN_DIG_V2)) return false;
  if (verb === 'mg-cashout') return true;
  const card = view.hand[slot];
  return Boolean(card) && (verb === 'mg-discard' ||
    (verb === cardVerb(card) && Boolean(view.targets[slot][rot]?.includes(cell))));
}

const finish = (game, outcome) => ({ ...game, phase: 'terminal', outcome });
const cashout = (game, connected) => finish(game, cashGold(connected) ? 'deep-cashout' : 'cashout');
function step(game, command) {
  if (!allows(publicView(game), command)) throw new Error('invalidMinigameAction');
  const [verb, slot, cell, rot] = command;
  if (verb === 'mg-forfeit') return finish(game, 'forfeit');
  if (verb === 'mg-cashout') return cashout(game, connectedCells(game.board));

  const { board, hand, deck, revealed } = game;
  const next = { ...game, board: [...board], hand: [...hand], deck: deck.slice(1), revealed: [...revealed],
    last: verb === 'mg-discard' ? { verb, card: hand[slot] } : { verb, cell } };
  next.hand[slot] = deck[0] ?? null;
  if (verb === 'mg-place') next.board[cell] = tunnelOrientations(hand[slot])[rot];
  if (verb === 'mg-blast') next.board[cell] = 0;
  if (verb === 'mg-survey') next.revealed.push(cell);

  const connected = connectedCells(next.board);
  const hits = goals.filter(goal => connected.has(goal));
  if (hits.length > 1) throw new Error('multipleConnectedVeins');
  if (hits.length) {
    const [goal] = hits;
    if (!next.revealed.includes(goal)) next.revealed.push(goal);
    return finish(next, next.veins[goals.indexOf(goal)]);
  }
  if (!next.hand.some(Boolean)) return cashout(next, connected);
  if (next.faceUp && (verb === 'mg-place' || verb === 'mg-discard')) {
    const entry = chooseSabotage(next.board, publicGoalFacts(next), next.faceUp, verb === 'mg-place' ? cell : null);
    if (entry.cell !== undefined) next.board[entry.cell] = entry.rot === undefined ? 0 : ports[entry.rot];
    next.recap = [...game.recap, entry];
    next.last = { ...next.last, reacted: true };
    next.faceUp = game.enemyDeck[0] ?? null;
    next.enemyDeck = game.enemyDeck.slice(1);
  }
  return next;
}

export const dwarvenSaboteurDuel = Object.freeze({ actions: dwarvenVeinDig.actions, deal, allows, step, publicView, settle: dwarvenVeinDig.settle });
