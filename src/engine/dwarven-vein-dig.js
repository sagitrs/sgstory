export const DWARVEN_VEIN_DIG = 'dwarven-vein-dig/1';
export const DWARVEN_VEIN_DIG_V2 = 'dwarven-vein-dig/2';
export const SABOTEUR_MINE_WIDTH = 6;
export const SABOTEUR_MINE_GOALS = Object.freeze([5, 11, 17]);
export const SABOTEUR_MINE_HUB = 7;
export const isSaboteurDigCell = cell => Number.isInteger(cell) && cell >= 0 && cell < 24 &&
  cell !== SABOTEUR_MINE_HUB && cell % SABOTEUR_MINE_WIDTH >= 1 && cell % SABOTEUR_MINE_WIDTH <= 4;
export const MINE_WIDTH = 5;
export const MINE_HEIGHT = 4;
export const MINE_ENTRANCE = 5;
export const MINE_GOALS = Object.freeze([4, 9, 14]);
export const TUNNEL_MASKS = Object.freeze({ straight: 10, bend: 3, tee: 11, cross: 15 });

const size = MINE_WIDTH * MINE_HEIGHT;
const cells = Array.from({ length: size }, (_, cell) => cell);
const column = cell => cell % MINE_WIDTH;
export const isDigCell = cell => Number.isInteger(cell) && cell >= 0 && cell < size &&
  column(cell) > 0 && column(cell) < MINE_WIDTH - 1;

const work = cells.filter(isDigCell);
const ports = [1, 2, 4, 8];
const edges = cells.map(cell => [
  cell >= MINE_WIDTH ? cell - MINE_WIDTH : null,
  column(cell) < MINE_WIDTH - 1 ? cell + 1 : null,
  cell < size - MINE_WIDTH ? cell + MINE_WIDTH : null,
  column(cell) > 0 ? cell - 1 : null,
].flatMap((neighbor, i) => neighbor === null ? [] : [{ neighbor, port: ports[i], opposite: ports[(i + 2) % 4] }]));

const actions = Object.freeze({ 'mg-place': 4, 'mg-survey': 3, 'mg-blast': 3, 'mg-discard': 2, 'mg-cashout': 1 });
export const isDigVerb = verb => Object.hasOwn(actions, verb);
export const isDigCellAction = verb => actions[verb] === 3 || actions[verb] === 4;
export function validDigCommand(command, gameId) {
  const [verb, slot, cell, rot] = command;
  if (!isDigVerb(verb) || command.length !== actions[verb]) return false;
  const v1 = gameId === undefined || gameId === DWARVEN_VEIN_DIG;
  const v2 = gameId === undefined || gameId === DWARVEN_VEIN_DIG_V2;
  if (!v1 && !v2) return false;
  if (verb === 'mg-cashout') return true;
  if (!Number.isInteger(slot) || slot < 0 || slot > 2) return false;
  if (verb === 'mg-discard') return true;
  if (verb === 'mg-survey') return (v1 && MINE_GOALS.includes(cell)) || (v2 && SABOTEUR_MINE_GOALS.includes(cell));
  return ((v1 && isDigCell(cell)) || (v2 && isSaboteurDigCell(cell))) && (verb === 'mg-blast' || (Number.isInteger(rot) && rot >= 0 && rot < 4));
}

export function rotateTunnel(mask) {
  return ((mask << 1) & 15) | (mask >> 3);
}

const orientations = Object.fromEntries(Object.entries(TUNNEL_MASKS).map(([card, base]) => {
  const masks = [base];
  for (let mask = rotateTunnel(base); mask !== base; mask = rotateTunnel(mask)) masks.push(mask);
  return [card, Object.freeze(masks)];
}));
export const tunnelOrientations = card => Object.hasOwn(orientations, card) ? orientations[card] : [];

function reachable(board) {
  const queue = [MINE_ENTRANCE];
  const seen = new Set(queue);
  for (const cell of queue) {
    if (MINE_GOALS.includes(cell)) continue;
    for (const { neighbor, port, opposite } of edges[cell]) {
      if (seen.has(neighbor) || !(board[cell] & port) || !(board[neighbor] & opposite)) continue;
      seen.add(neighbor);
      queue.push(neighbor);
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
    if (isDigCell(neighbor) && board[neighbor] && open !== mutual) return false;
    if (open && mutual && connected.has(neighbor)) attached = true;
  }
  return attached;
}

function deal({ rng }) {
  const board = Array(size).fill(0);
  board[MINE_ENTRANCE] = 2;
  for (const goal of MINE_GOALS) board[goal] = 8;
  return {
    board, veins: rng('veins').shuffle(['gold-vein', 'minor-ore', 'cave-in']),
    revealed: [], hand: ['straight', 'bend', 'survey'],
    deck: ['straight', 'straight', ...rng('miners/tail').shuffle(['bend', 'bend', 'tee', 'tee', 'cross', 'survey', 'blast'])],
    phase: 'play', last: null,
  };
}

function targets(game, connected, card) {
  if (card === 'survey') return [MINE_GOALS.filter(cell => !game.revealed.includes(cell))];
  if (card === 'blast') return [work.filter(cell => game.board[cell])];
  return tunnelOrientations(card).map(mask => work.filter(cell => fits(game.board, connected, cell, mask)));
}

const cardVerb = card => card === 'survey' ? 'mg-survey' : card === 'blast' ? 'mg-blast' : 'mg-place';

function allows(view, command) {
  const [verb, slot, cell, rot = 0] = command;
  if (verb === 'mg-forfeit') return view.phase === 'play' && command.length === 1;
  if (!validDigCommand(command, DWARVEN_VEIN_DIG) || !view.legal.includes(verb)) return false;
  if (verb === 'mg-cashout') return true;
  const card = view.hand[slot];
  return Boolean(card) && (verb === 'mg-discard' ||
    (verb === cardVerb(card) && Boolean(view.targets[slot][rot]?.includes(cell))));
}

function publicView(game) {
  const connected = reachable(game.board);
  const available = game.hand.map(card => targets(game, connected, card));
  const legal = game.phase !== 'play' ? [] : ['mg-cashout', 'mg-forfeit', 'mg-discard',
    ...new Set(game.hand.flatMap((card, slot) => available[slot].some(cells => cells.length) ? [cardVerb(card)] : []))];
  return {
    phase: game.phase, hand: [...game.hand], remaining: game.deck.length, targets: available, legal,
    cells: cells.map(cell => {
      if (cell === MINE_ENTRANCE) return { kind: 'entrance' };
      if (MINE_GOALS.includes(cell)) return { kind: 'goal', vein: game.revealed.includes(cell) ? game.veins[MINE_GOALS.indexOf(cell)] : null };
      if (!isDigCell(cell)) return { kind: 'bedrock' };
      const mask = game.board[cell];
      return mask ? { kind: 'tunnel', mask, connected: connected.has(cell) } : { kind: 'empty' };
    }),
    last: game.last && { ...game.last },
  };
}

const payouts = Object.freeze({ 'gold-vein': 22, 'minor-ore': 9, 'cave-in': 0, 'deep-cashout': 4, cashout: 0, forfeit: 0 });
const finish = (game, outcome) => ({ ...game, phase: 'terminal', outcome });
const cashout = (game, connected) => finish(game, work.some(cell => connected.has(cell) && column(cell) >= 2) ? 'deep-cashout' : 'cashout');

function step(game, command) {
  if (!allows(publicView(game), command)) throw new Error('invalidMinigameAction');
  const [verb, slot, cell, rot] = command;
  if (verb === 'mg-forfeit') return finish(game, 'forfeit');
  if (verb === 'mg-cashout') return cashout(game, reachable(game.board));

  const { board, hand, deck, revealed } = game;
  const next = { ...game, board: [...board], hand: [...hand], deck: deck.slice(1), revealed: [...revealed],
    last: verb === 'mg-discard' ? { verb, card: hand[slot] } : { verb, cell } };
  next.hand[slot] = deck[0] ?? null;
  if (verb === 'mg-place') next.board[cell] = tunnelOrientations(hand[slot])[rot];
  if (verb === 'mg-blast') next.board[cell] = 0;
  if (verb === 'mg-survey') next.revealed.push(cell);

  const connected = reachable(next.board);
  // Every tile was connected when placed. An older tile with a goal-facing
  // port would already have ended the game, even if Blast later cut its path.
  const veins = MINE_GOALS.filter(goal => connected.has(goal));
  if (veins.length > 1) throw new Error('multipleConnectedVeins');
  if (veins.length === 1) {
    const [goal] = veins;
    if (!next.revealed.includes(goal)) next.revealed.push(goal);
    return finish(next, next.veins[MINE_GOALS.indexOf(goal)]);
  }
  return next.hand.some(Boolean) ? next : cashout(next, connected);
}

function settle(game, choice) {
  if (game.phase !== 'terminal' || choice !== undefined) throw new Error('invalidMinigameAction');
  const { outcome } = game, gold = payouts[outcome];
  return { effects: gold ? [{ type: 'gold', amount: gold }] : [], receipt: { outcome, gold } };
}

export const dwarvenVeinDig = Object.freeze({ actions, deal, allows, step, publicView, settle });
