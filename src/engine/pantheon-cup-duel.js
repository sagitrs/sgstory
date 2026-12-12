import { cupPrize } from './kiln-cup-duel.js';
import { deepFreeze } from './types.js';

export const KILN_CUP_DUEL_V2 = 'kiln-cup-duel/2';
export const PANTHEON_PAIRS = deepFreeze([
  ['hermes', 'Hermes', '赫尔墨斯', 'Judgement', '审判', 2, 1],
  ['dionysus', 'Dionysus', '狄俄尼索斯', 'The Fool', '愚者', 3, 3],
  ['heracles', 'Heracles', '赫拉克勒斯', 'Strength', '力量', 5, 4],
  ['cupid', 'Cupid', '丘比特', 'The Lovers', '恋人', 4, 6],
  ['zeus', 'Zeus', '宙斯', 'The World', '世界', 6, 5],
  ['ares', 'Ares', '阿瑞斯', 'The Chariot', '战车', 1, 4],
  ['hecate', 'Hecate', '赫卡忒', 'The Moon', '月亮', -2, 2],
].map(([id, en, zh, tarot, name, value, min]) => ({
  id, drink: { en, 'zh-CN': zh }, tarot: { en: tarot, 'zh-CN': name }, value, min,
})));
export const PANTHEON_TRIALS = Object.freeze(['reverse', 'fog', 'seal', 'toll', 'ward']);
export const CUP_XP = Object.freeze([0, 20, 40, 70, 100]);
const pool = PANTHEON_PAIRS.map((_, i) => i);
const pairs = Object.fromEntries(PANTHEON_PAIRS.map(pair => [pair.id, pair]));
const slots = [0, 1, 2];
const actions = Object.freeze({ 'mg-cup-reroll': 1, 'mg-cup-lock': 1, 'mg-cup-card': 2, 'mg-cup-take': 2 });

export function cupTier(xp) {
  if (!Number.isInteger(xp) || xp < 0 || xp > 100) throw new RangeError('Invalid cup XP');
  const level = CUP_XP.findLastIndex(start => xp >= start);
  return { level, playerMaxTipsy: 13 + 2 * level, handCap: 3 + Math.floor(level / 2), nextXP: CUP_XP[level + 1] ?? null };
}

// Inspect descriptors before reading either element, including at the scene boundary.
export function validCupCommand(action, gameId = KILN_CUP_DUEL_V2) {
  if (gameId !== KILN_CUP_DUEL_V2 || !Array.isArray(action) || Object.getPrototypeOf(action) !== Array.prototype ||
      ![1, 2].includes(action.length) || Reflect.ownKeys(action).length !== action.length + 1) return false;
  const first = Object.getOwnPropertyDescriptor(action, '0');
  if (!first?.enumerable) return false;
  const verb = first.value;
  if (action.length === 1) return verb === 'mg-cup-reroll' || verb === 'mg-cup-lock' || verb === 'mg-forfeit';
  const second = Object.getOwnPropertyDescriptor(action, '1');
  if (!second?.enumerable) return false;
  const target = second.value;
  if (typeof target !== 'string') return false;
  return (verb === 'mg-cup-card' && /^[0-4]-[012x]$/.test(target)) ||
    (verb === 'mg-cup-take' && /^[012]$/.test(target)) || (verb === 'mg-claim' && target.length > 0);
}

function allows(view, action) {
  return validCupCommand(action) && view.legal.includes(action[0]) &&
    (action.length === 1 || view.choices[action[0]]?.includes(action[1]) === true);
}

const drawTray = (game, draw) => game.rng(`r/${game.round}/tray/${draw}`).shuffle(pool)
  .slice(0, 3).map(i => PANTHEON_PAIRS[i].id);

function startRound(game) {
  const { round, playerTipsy, hand, rng } = game;
  const trialIds = [];
  if (round % 3 === 0) {
    for (const index of rng(`r/${round}/trial`).shuffle([0, 1, 2, 3, 4])) {
      const id = PANTHEON_TRIALS[index];
      if ((id === 'reverse' && trialIds.includes('ward')) || (id === 'ward' && trialIds.includes('reverse'))) continue;
      trialIds.push(id);
      if (trialIds.length === (playerTipsy >= 8 ? 2 : 1)) break;
    }
  }
  const free = trialIds.includes('seal') && hand.length ? rng(`r/${round}/free`).nextInt(0, hand.length - 1) : -1;
  return { ...game, phase: 'tray', trialIds, free, tray: drawTray(game, 0), rerolled: false,
    cups: [], finisher: null, tax: 0 };
}

const contextKeys = ['rng', 'classCards', 'host', 'xpStart', 'seed', 'source', 'r', 'col'];
function deal(context) {
  if (Reflect.ownKeys(context).some(key => !contextKeys.includes(key) ||
      !Object.hasOwn(Object.getOwnPropertyDescriptor(context, key), 'value'))) throw new TypeError('Invalid cup context');
  const { rng, classCards = [], host, xpStart } = context;
  if (typeof rng !== 'function' || !Array.isArray(classCards) ||
      !['story', 'camp', 'sandbox', 'tavern'].includes(host) || (host === 'sandbox' && xpStart !== 0)) {
    throw new TypeError('Invalid cup context');
  }
  return startRound({ rng, host, xpStart, ...cupTier(xpStart), playerTipsy: 0, keeperTipsy: 0, round: 1,
    hand: [PANTHEON_PAIRS[rng('opening').pick(pool)].id],
    prize: deepFreeze(structuredClone(cupPrize(classCards, rng('reward/class')))),
    outcome: null, overkill: false, last: null });
}

function targets(id, cups) {
  switch (id) {
    case 'hermes': return cups.filter(c => c.id === null).map(c => c.slot);
    case 'zeus': return cups.some(c => c.id === null) ? ['x'] : [];
    case 'heracles': return cups.filter(c => c.mark === 'base').map(c => c.slot);
    case 'hecate': return cups.filter(c => c.mark !== 'moon').map(c => c.slot);
    default: return ['x'];
  }
}

function publicView(game) {
  const { phase, round, playerTipsy, keeperTipsy, playerMaxTipsy, xpStart, level, handCap,
    rerolled, trialIds, finisher, tray, prize, last, outcome, overkill } = game;
  const cups = game.cups.map(({ id, value, mark, known }, slot) =>
    ({ slot, id: known ? id : null, value: known ? value : null, mark }));
  const legal = [], choices = {}, plays = [];
  const hand = game.hand.map((id, slot) => {
    const min = pairs[id].min + (trialIds.includes('fog') ? 2 : 0);
    const options = targets(id, cups);
    const why = trialIds.includes('seal') && game.free !== slot ? 'seal' :
      playerTipsy < min ? 'threshold' : trialIds.includes('toll') && playerTipsy + 1 >= playerMaxTipsy ? 'tax' :
      (phase === 'play' && !options.length) || !['tray', 'play'].includes(phase) ? 'no-target' : null;
    if (!why && phase === 'play') for (const target of options) plays.push(`${slot}-${target}`);
    return { slot, id, min, locked: why !== null, why };
  });
  if (phase === 'tray') {
    if (!rerolled) legal.push('mg-cup-reroll');
    legal.push('mg-cup-lock');
  }
  if (plays.length) {
    legal.push('mg-cup-card');
    choices['mg-cup-card'] = plays;
  }
  if (phase === 'play' || phase === 'pick') {
    legal.push('mg-cup-take');
    choices['mg-cup-take'] = ['0', '1', '2'];
  }
  if (phase === 'claim') {
    legal.push('mg-claim');
    choices['mg-claim'] = prize ? [prize.id, 'gold'] : ['gold'];
  }
  if (phase !== 'terminal') legal.push('mg-forfeit');
  return { phase, round, playerTipsy, keeperTipsy, playerMaxTipsy, keeperMaxTipsy: 15, xpStart, level, handCap,
    rerolled, trialIds: [...trialIds], finisher, tray: [...tray], cups, hand, legal, choices,
    prize, last, outcome, overkill };
}

function playCard(game, choice) {
  const hand = [...game.hand];
  const [id] = hand.splice(Number(choice[0]), 1);
  const cups = game.cups.map(c => ({ ...c }));
  const cup = cups[choice[2]];
  const toll = Number(game.trialIds.includes('toll'));
  // Only the reserved entity can be played under Seal. Its removal exhausts the exemption.
  const next = { ...game, hand, cups, free: -1, tax: game.tax + toll, playerTipsy: game.playerTipsy + toll };
  switch (id) {
    case 'hermes':
      cup.known = true;
      if (cups.filter(c => c.known).length === 2) cups.forEach(c => { c.known = true; });
      break;
    case 'zeus':
      cups.sort((a, b) => a.value - b.value);
      cups.forEach(c => { c.known = true; });
      break;
    case 'heracles':
      cup.mark = 'double';
      cup.value *= 2;
      break;
    case 'hecate':
      cup.mark = 'moon';
      cup.value = -3;
      break;
    default:
      next.finisher = id;
      next.phase = 'pick';
  }
  return next;
}

function result(round, player, keeper, max) {
  if (player >= max) return keeper >= 15 ? 'draw' : 'passout';
  if (keeper >= 15) return 'win';
  if (round < 9) return null;
  const margin = (max - player) - (15 - keeper);
  return margin > 0 ? 'win' : margin < 0 ? 'points-loss' : 'draw';
}

function toast(game, slot) {
  const { round, trialIds, finisher, tax, playerMaxTipsy } = game;
  const faces = game.cups.map(({ id, value }) => ({ id, value }));
  const rest = slots.filter(i => i !== slot);
  const smashed = finisher === 'ares' ? slot : null;
  const mine = finisher === 'dionysus' ? rest : smashed === null ? [slot] : [];
  const opponent = finisher === 'dionysus' ? slot : game.rng(`r/${round}/keeper`).pick(rest);
  const a = mine.reduce((sum, i) => sum + faces[i].value, 0), b = faces[opponent].value;
  const transfer = finisher === 'cupid' ? Math.max(0, a) : 0;
  const playerTipsy = Math.max(0, game.playerTipsy + a - transfer);
  const raw = Math.max(0, game.keeperTipsy + (trialIds.includes('reverse') ? -Math.abs(b) : b) + transfer);
  const saved = trialIds.includes('ward') && raw >= 15 && raw < 19;
  const keeperTipsy = saved ? 12 : raw;
  const received = mine.map(i => faces[i].id);
  const hand = [...game.hand, ...received];
  const discarded = hand.splice(0, Math.max(0, hand.length - game.handCap));
  const last = deepFreeze({ round, trialIds: [...trialIds], faces, mine, opponent, smashed, received, discarded, tax,
    transfer, saved, playerTipsy, keeperTipsy });
  const outcome = result(round, playerTipsy, keeperTipsy, playerMaxTipsy);
  const next = { ...game, playerTipsy, keeperTipsy, hand, last, outcome, overkill: outcome === 'win' && keeperTipsy >= 19 };
  if (!outcome) return startRound({ ...next, round: round + 1 });
  return { ...next, phase: outcome === 'win' && game.host !== 'camp' ? 'claim' : 'terminal',
    trialIds: [], cups: [], tray: [], free: -1, tax: 0, finisher: null, rerolled: false };
}

function step(game, action) {
  if (!allows(publicView(game), action)) throw new Error('invalidMinigameAction');
  const [verb, choice] = action;
  switch (verb) {
    case 'mg-forfeit': return { ...game, phase: 'terminal', outcome: 'forfeit', overkill: false };
    case 'mg-claim': return { ...game, phase: 'terminal', claim: choice };
    case 'mg-cup-reroll': return { ...game, tray: drawTray(game, 1), rerolled: true };
    case 'mg-cup-lock': return { ...game, phase: 'play',
      cups: game.rng(`r/${game.round}/shuffle`).shuffle(game.tray)
        .map(id => ({ id, value: pairs[id].value, mark: 'base', known: false })) };
    case 'mg-cup-card': return playCard(game, choice);
    case 'mg-cup-take': return toast(game, Number(choice));
  }
}

function settle(game, choice) {
  if (game.phase !== 'terminal') throw new Error('minigameNotTerminal');
  if (choice !== game.claim) throw new Error('invalidMinigameAction');
  const { outcome, round, playerTipsy, keeperTipsy, overkill, xpStart, last, host } = game;
  const xpGain = host === 'sandbox' || outcome === 'forfeit' ? 0 : Math.min(100 - xpStart, playerTipsy);
  const gold = host === 'camp' ? 0 : outcome === 'draw' ? 4 : (choice === 'gold' ? 12 : 0) + (overkill ? 6 : 0);
  const cardId = choice && choice !== 'gold' ? choice : null;
  const effects = [];
  const economic = host === 'story' || host === 'sandbox';
  const curse = economic && outcome === 'passout';
  if (economic && gold) effects.push({ type: 'gold', amount: gold });
  if (economic && cardId) effects.push({ type: 'card-offer', pool: 'class', tier: 'common' });
  if (curse) effects.push({ type: 'curse', cardId: 'hungover' });
  return { effects, ...(cardId && { offeredCardId: cardId }),
    receipt: { outcome, round, playerTipsy, keeperTipsy, overkill, gold, ...(cardId && { cardId }),
      ...(curse && { curse: 'hungover' }), xpStart, xpGain, xpEnd: xpStart + xpGain, last } };
}

export const pantheonCupDuel = Object.freeze({ actions, deal, allows, step, publicView, settle });
