import { DWARVEN_VEIN_DIG, DWARVEN_VEIN_DIG_V2 } from '../engine/dwarven-vein-dig.js';
import { FORGE_OVERHEAT } from '../engine/forge-overheat.js';
import { KILN_CUP_DUEL } from '../engine/kiln-cup-duel.js';
import { MINIGAMES } from '../engine/minigames.js';
import { sandboxUpgrade } from '../engine/sandbox-policy.js';
import { deepFreeze } from '../engine/types.js';
import { LEGACY_DIG_PRINTING, minigamePrinting, SABOTEUR_DIG_PRINTING } from './minigame-printings.js';
import { getTravelerJob } from './traveler-jobs.js';

export const TAVERN_V1_GAME_IDS = Object.freeze([FORGE_OVERHEAT, KILN_CUP_DUEL]);
export const PRACTICE_JOBS = Object.freeze(['warrior', 'rogue']);

function forgePractice(heroId) {
  const deck = getTravelerJob(heroId).starterDeck.map((cardId, index) =>
    ({ id: `practice-${index}`, cardId, upgraded: false }));
  const upgrades = deck.map(card => sandboxUpgrade({ heroId, deck }, card.id)).filter(Boolean);
  return { upgrades, upgrade: id => upgrades.some(card => card.instanceId === id) };
}

export function buildTavernCatalog(descriptors, { printingFor = minigamePrinting, kernels = MINIGAMES } = {}) {
  const ids = new Set(), orders = new Set();
  return deepFreeze([...descriptors].sort((a, b) => a.order - b.order).map(table => {
    const printing = printingFor(table.printingId);
    if (ids.has(table.gameId) || orders.has(table.order) || printing?.gameId !== table.gameId ||
        !Object.hasOwn(kernels, table.gameId) || !Number.isSafeInteger(table.order) || table.order < 1 ||
        !Number.isSafeInteger(table.maxCommands) || table.maxCommands < 1 ||
        typeof table.practiceContext !== 'function' || typeof table.recordFromReceipt !== 'function' ||
        !Object.hasOwn(table.metricLabels, 'bestGold')) throw new TypeError('Invalid Tavern table descriptor');
    ids.add(table.gameId);
    orders.add(table.order);
    return { ...table, printing };
  }));
}

const bestGold = ['Best simulated gold', '最高模拟金币'];
const bestGoldRule = ['Best simulated gold is the most gold earned at one finished table.', '最高模拟金币为单桌结算所得的最高金币。'];
const legacyDig = {
  gameId: DWARVEN_VEIN_DIG, printingId: LEGACY_DIG_PRINTING, order: 3,
  hook: ['Lay tunnels to reach a hidden vein.', '铺设巷道，探寻暗脉。'],
  practiceContext: () => ({}),
  recordFromReceipt: ({ outcome, gold }) => ({
    win: outcome === 'gold-vein' || outcome === 'minor-ore', perfect: outcome === 'gold-vein',
    bests: { bestGold: gold },
  }),
  metricLabels: { bestGold }, metricRules: { bestGold: bestGoldRule }, maxCommands: 32,
};

export const TAVERN_TABLES = buildTavernCatalog([
  {
    gameId: FORGE_OVERHEAT, printingId: 'minigame/forge-overheat/v1', order: 1,
    hook: ['Draw one coal at a time and aim for 21°.', '逐块添炭，争取 21° 出炉。'],
    practiceContext: forgePractice,
    recordFromReceipt: ({ outcome, gold, temperature }) => ({
      win: outcome === 'tempered' || outcome === 'perfect', perfect: outcome === 'perfect',
      bests: { bestGold: gold, bestTemp: outcome === 'overheat' ? null : temperature },
    }),
    metricLabels: { bestGold, bestTemp: ['Highest finished temperature', '最高出炉温度'] },
    metricRules: { bestGold: bestGoldRule, bestTemp: ['Highest finished temperature excludes overheat and abandoned tables.',
      '最高出炉温度不计过热及弃桌。'] },
    metricFormats: { bestTemp: '°' }, maxCommands: 32,
  },
  {
    gameId: KILN_CUP_DUEL, printingId: 'minigame/kiln-cup-duel/v1', order: 2,
    hook: ['Drink the next cup or serve it to the Keeper.', '自己喝，或递给司炉人。'],
    practiceContext: id => ({ classCards: getTravelerJob(id).jobCards }),
    recordFromReceipt: ({ outcome, gold, playerTipsy, keeperTipsy }) => ({
      win: outcome === 'win', perfect: outcome === 'win' && playerTipsy === 0,
      bests: { bestGold: gold, bestMargin: outcome === 'win' ? keeperTipsy - playerTipsy : null },
    }),
    metricLabels: { bestGold, bestMargin: ['Largest winning margin', '最大胜局分差'] },
    metricRules: { bestGold: bestGoldRule, bestMargin: ['Winning margin is the Keeper’s Tipsy minus yours in a victory.',
      '胜局分差为获胜时司炉人的醉意减去你的醉意。'] },
    metricFormats: { bestMargin: '+' }, maxCommands: 32,
  },
  { ...legacyDig, gameId: DWARVEN_VEIN_DIG_V2, printingId: SABOTEUR_DIG_PRINTING,
    lobbyTitle: ['Saboteur Duel', '破坏者对抗'],
    hook: ['Read the intent and defend your route.', '看清敌方预告，守住巷道。'] },
]);
export const ARCHIVED_TAVERN_TABLES = buildTavernCatalog([legacyDig]);
