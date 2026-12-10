export const KILN_CUP_DUEL = 'kiln-cup-duel/1';
export const CUP_TYPES = Object.freeze(['water', 'amber', 'kiln-red']);
export const CUP_TRICKS = Object.freeze(['nose', 'cool-rag', 'tin-lid']);

const cups = ['water', 'water', 'amber', 'kiln-red', 'kiln-red'];
const delta = { water: -1, amber: 1, 'kiln-red': 2 };
const other = seat => seat === 'player' ? 'keeper' : 'player';
const counts = queue => Object.fromEntries(CUP_TYPES.map(type => [type, queue.filter(cup => cup === type).length]));

export function cupPrize(classCards, rng) {
  const common = new Map(classCards.filter(card => card.rarity === 'common').map(card => [card.id, card]));
  const ids = [...common.keys()].sort();
  return ids.length ? common.get(rng.pick(ids)) : null;
}

function deal({ rng, classCards = [] }) {
  const seat = id => {
    const [first, ...deck] = rng(`tricks/${id}`).shuffle(CUP_TRICKS);
    return { tipsy: 0, lid: false, hand: [first], deck, crossed: [] };
  };
  return { phase: 'play', round: 1, queue: rng('cups/1').shuffle(cups), secondRound: rng('cups/2').shuffle(cups),
    actor: 'player', seats: { player: seat('player'), keeper: seat('keeper') }, usedTrick: false, peek: null,
    prize: cupPrize(classCards, rng('reward/class')), last: [], recap: [] };
}

function tableInfo(game) {
  const remaining = counts(game.queue);
  const types = CUP_TYPES.filter(type => remaining[type]);
  return { remaining, known: game.peek ?? (types.length === 1 ? types[0] : null), distinct: types.length };
}

function legalTricks(game, { known, distinct }) {
  if (game.usedTrick) return [];
  const { hand, lid, tipsy } = game.seats[game.actor];
  const available = { nose: known === null && distinct > 1, 'cool-rag': tipsy > 0, 'tin-lid': !lid };
  return hand.filter(trick => available[trick]);
}

// The policy takes only public information. In particular it cannot read either deck or the cup queue.
export function keeperChoice({ remaining, known, tipsy, lid, legalTricks }) {
  const water = remaining.water, alcohol = remaining.amber + remaining['kiln-red'];
  const trick = [
    tipsy >= 3 && 'cool-rag',
    known === null && water > 0 && alcohol > 0 && 'nose',
    !lid && alcohol > 0 && 'tin-lid',
  ].find(candidate => legalTricks.includes(candidate));
  const drinker = known === null ? (water >= alcohol ? 'keeper' : 'player') : (known === 'water' ? 'keeper' : 'player');
  return { trick, drinker };
}

function playTrick(game, trick, events) {
  const { actor } = game;
  const seat = game.seats[actor];
  seat.hand = seat.hand.filter(card => card !== trick);
  game.usedTrick = true;
  if (trick === 'nose') game.peek = game.queue[0];
  if (trick === 'cool-rag') seat.tipsy--;
  if (trick === 'tin-lid') seat.lid = true;
  events.push({ actor, trick, ...(trick === 'nose' && { cup: game.peek }) });
}

function finish(game, outcome) {
  game.outcome = outcome;
  game.phase = outcome === 'win' ? 'claim' : 'terminal';
}

function drink(game, drinker, events) {
  const { actor, seats } = game;
  const [cup, ...queue] = game.queue;
  game.queue = queue;
  game.peek = null;
  const seat = seats[drinker];
  const shielded = seat.lid && delta[cup] > 0;
  if (shielded) seat.lid = false;
  const before = seat.tipsy;
  seat.tipsy = Math.max(0, Math.min(5, before + delta[cup] - Number(shielded)));
  events.push({ actor, drinker, cup, tipsy: seat.tipsy, shielded });
  if (seat.tipsy === 5) return finish(game, drinker === 'keeper' ? 'win' : 'passout');
  for (const threshold of [1, 3]) {
    if (before >= threshold || seat.tipsy < threshold || seat.crossed.includes(threshold)) continue;
    seat.crossed.push(threshold);
    const trick = seat.deck.shift();
    const discarded = seat.hand.length === 2;
    if (!discarded) seat.hand.push(trick);
    events.push({ drinker, trick, threshold, discarded });
  }
  game.usedTrick = false;
  if (queue.length) {
    game.actor = cup === 'water' && drinker === actor ? actor : other(actor);
    return;
  }
  seats.player.lid = seats.keeper.lid = false;
  if (game.round === 1) {
    game.round = 2;
    game.queue = game.secondRound;
    game.actor = 'keeper';
    events.push({ round: 2 });
    return;
  }
  const difference = seats.player.tipsy - seats.keeper.tipsy;
  finish(game, difference < 0 ? 'win' : difference === 0 ? 'draw' : 'points-loss');
}

function runKeeper(game) {
  const recap = [];
  while (game.phase === 'play' && game.actor === 'keeper') {
    const decide = () => {
      const info = tableInfo(game);
      const { tipsy, lid } = game.seats.keeper;
      return keeperChoice({ ...info, tipsy, lid, legalTricks: legalTricks(game, info) });
    };
    const { trick } = decide();
    if (trick) playTrick(game, trick, recap);
    drink(game, decide().drinker, recap);
  }
  game.recap = recap;
}

function publicView(game) {
  const { phase, round, peek, prize, last, recap } = game;
  const info = tableInfo(game);
  const playing = phase === 'play' && game.actor === 'player';
  const tricks = playing ? legalTricks(game, info) : [];
  const choices = playing ? { 'mg-trick': tricks, 'mg-drink': ['self', 'keeper'] } :
    phase === 'claim' ? { 'mg-claim': prize ? [prize.id, 'gold'] : ['gold'] } : {};
  const seat = ({ tipsy, lid, hand }) => ({ tipsy, lid, hand });
  return { phase, round, remaining: info.remaining, known: info.known, peek, prize, last, recap,
    player: seat(game.seats.player), keeper: seat(game.seats.keeper),
    legal: playing ? ['mg-drink', ...(tricks.length ? ['mg-trick'] : []), 'mg-forfeit'] :
      phase === 'claim' ? ['mg-claim', 'mg-forfeit'] : [],
    choices,
  };
}

function step(game, [verb, choice]) {
  const { legal, choices } = publicView(game);
  if (!legal.includes(verb) || (choices[verb] ? !choices[verb].includes(choice) : choice != null)) {
    throw new Error('invalidMinigameAction');
  }
  if (verb === 'mg-forfeit') return { ...game, phase: 'terminal', outcome: 'forfeit' };
  if (verb === 'mg-claim') return { ...game, phase: 'terminal' };
  const next = { ...game, seats: structuredClone(game.seats), last: [] };
  if (verb === 'mg-trick') playTrick(next, choice, next.last);
  else {
    drink(next, choice === 'self' ? 'player' : 'keeper', next.last);
    runKeeper(next);
  }
  return next;
}

function settle(game, choice) {
  if (game.phase !== 'terminal') throw new Error('minigameNotTerminal');
  const { outcome, prize, seats } = game;
  if (outcome === 'win' ? choice !== 'gold' && (!prize || choice !== prize.id) : choice != null) {
    throw new Error('invalidMinigameAction');
  }
  const card = outcome === 'win' && choice !== 'gold' ? prize : null;
  const gold = outcome === 'draw' ? 4 : outcome === 'win' && !card ? 12 : 0;
  const effects = [];
  if (gold) effects.push({ type: 'gold', amount: gold });
  if (card) effects.push({ type: 'card-offer', pool: 'class', tier: 'common' });
  if (outcome === 'passout') effects.push({ type: 'curse', cardId: 'hungover' });
  return { effects, ...(card && { offeredCardId: card.id }),
    receipt: { outcome, gold, playerTipsy: seats.player.tipsy, keeperTipsy: seats.keeper.tipsy,
      ...(outcome !== 'forfeit' && { last: game.last, recap: game.recap }),
      ...(card && { cardId: card.id }), ...(outcome === 'passout' && { curse: 'hungover' }) } };
}

export const kilnCupDuel = Object.freeze({
  actions: Object.freeze({ 'mg-trick': 2, 'mg-drink': 2 }), deal, step, publicView, settle,
});
