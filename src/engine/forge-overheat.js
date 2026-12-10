export const FORGE_OVERHEAT = 'forge-overheat/1';
export const FORGE_TECHNIQUES = Object.freeze(['mg-peek', 'mg-stoker', 'mg-vent', 'mg-quench']);

export function forgeBand(temperature) {
  if (temperature > 21) return 'overheat';
  if (temperature === 21) return 'perfect';
  if (temperature >= 17) return 'tempered';
  if (temperature >= 14) return 'rough';
  return 'unbaked';
}

const goldByBand = Object.freeze({ unbaked: 0, rough: 4, tempered: 9, perfect: 9, overheat: 2 });
const prize = (temperature, upgrades) => {
  const outcome = forgeBand(temperature);
  return { outcome, gold: outcome === 'perfect' && upgrades.length === 0 ? 17 : goldByBand[outcome] };
};

function deal({ rng, upgrades }) {
  return { order: rng('charcoal').shuffle([2, 3, 4, 5, 6, 7]), temperature: 0, draws: 0,
    used: [], peek: null, stoker: false, phase: 'play', upgrades, last: null };
}

function legal(game) {
  const { phase, order, peek, used, draws, temperature } = game;
  if (phase === 'claim') return ['mg-claim', 'mg-forfeit'];
  if (phase !== 'play') return [];
  const available = [order.length > 1 && peek === null, order.length > 0, temperature > 0, draws > 0 && order.length > 0];
  return ['mg-coal', ...FORGE_TECHNIQUES.filter((verb, i) => available[i] && !used.includes(verb)),
    ...(draws ? ['mg-take-out'] : []), 'mg-forfeit'];
}

function finish(next) {
  const { outcome } = prize(next.temperature, next.upgrades);
  return { ...next, outcome, phase: outcome === 'perfect' && next.upgrades.length ? 'claim' : 'terminal' };
}

function step(game, [verb, choice]) {
  if (!legal(game).includes(verb)) throw new Error('invalidMinigameAction');
  if (verb === 'mg-claim') {
    if (choice !== 'skip' && !game.upgrades.some(card => card.instanceId === choice)) throw new Error('invalidUpgrade');
    return { ...game, phase: 'terminal' };
  }
  if (verb === 'mg-forfeit') return { ...game, phase: 'terminal', outcome: 'forfeit' };
  if (verb === 'mg-take-out') return finish(game);
  const next = { ...game, last: { verb }, used: FORGE_TECHNIQUES.includes(verb) ? [...game.used, verb] : game.used };
  if (verb === 'mg-peek') return { ...next, peek: game.order[0] };
  if (verb === 'mg-stoker') return { ...next, stoker: true };
  if (verb === 'mg-vent') return { ...next, temperature: Math.max(0, game.temperature - 6) };
  const [raw, ...order] = game.order;
  const delta = Math.max(0, raw + (game.stoker ? 2 : 0) - (verb === 'mg-quench' ? 2 : 0));
  Object.assign(next, { temperature: game.temperature + delta, draws: game.draws + 1, order, peek: null, stoker: false,
    last: { verb, raw, delta } });
  return next.temperature > 21 || !order.length || verb === 'mg-quench' ? finish(next) : next;
}

function publicView(game) {
  const { temperature, order, used, peek, stoker, phase, upgrades, last } = game;
  return { temperature, remaining: [...order].sort((a, b) => a - b), used, peek, stoker, phase, upgrades, last,
    legal: legal(game), ...prize(temperature, upgrades) };
}

function settle(terminal, choice, { upgrade }) {
  if (terminal.phase !== 'terminal') throw new Error('minigameNotTerminal');
  if (terminal.outcome === 'forfeit' && choice != null) throw new Error('invalidMinigameAction');
  if (terminal.outcome === 'forfeit') return { effects: [], receipt: { outcome: 'forfeit', gold: 0, temperature: terminal.temperature } };
  const { temperature, upgrades } = terminal;
  const { outcome, gold } = prize(temperature, upgrades);
  const choosingUpgrade = outcome === 'perfect' && upgrades.length > 0;
  if (choosingUpgrade ? typeof choice !== 'string' : choice != null) throw new Error('invalidMinigameAction');
  const target = choosingUpgrade && choice !== 'skip' ? choice : null;
  if (target !== null && (!upgrades.some(card => card.instanceId === target) || !upgrade(target))) throw new Error('invalidUpgrade');
  return { effects: [...(gold ? [{ type: 'gold', amount: gold }] : []), ...(target ? [{ type: 'upgrade' }] : [])],
    selection: target ? { upgrade: [target] } : null,
    receipt: { outcome, gold, temperature, ...(target && { upgrade: target }) } };
}

export const forgeOverheat = Object.freeze({
  actions: Object.freeze({ 'mg-coal': 1, 'mg-peek': 1, 'mg-stoker': 1, 'mg-vent': 1, 'mg-quench': 1, 'mg-take-out': 1 }),
  deal, step, publicView, settle,
});
