import { createDefaultWorldRegistry, CURSE_CARDS, getHeroClass, STATUS_CARDS } from '../../src/worlds/index.js';

const registry = createDefaultWorldRegistry();
const ratio = (a, b) => b ? a / b : null;
const sum = (rows, value) => rows.reduce((total, row) => total + value(row), 0);
const mean = (rows, value) => ratio(sum(rows, value), rows.length);
const wins = rows => rows.filter(run => run.outcome === 'victory');
const valid = run => run.outcome === 'victory' || run.outcome === 'defeat';
const worldFloors = [21, 22, 23];
const reached = (rows, floor) => rows.filter(run => run.finalFloor >= floor).length;

function matrixRow(runs, heroId, botId) {
  const winners = wins(runs);
  return { heroId, botId, wins: winners.length, attempts: runs.length, winRate: ratio(winners.length, runs.length),
    reach: { 21: reached(runs, 21), 22: reached(runs, 22), 23: reached(runs, 23), victory: winners.length },
    avgWinnerHp: mean(winners, run => run.finalHp), avgLowestHpRatio: mean(runs, run => run.lowestHpRatio),
    avgBattlesWon: mean(runs, run => run.battlesWon), avgTurns: mean(runs, run => run.totalTurns),
    avgMsPerRun: mean(runs, run => run.elapsedMs), crashes: runs.filter(run => run.outcome === 'crash').length,
    softlocks: runs.filter(run => run.outcome === 'softlock').length };
}

function auditCard(def, runs, baseline, draftPool) {
  const cardId = def.id;
  const offered = sum(runs, run => run.cards.offered[cardId] ?? 0);
  const picked = sum(runs, run => run.cards.picked[cardId] ?? 0);
  const pickedFromOffers = sum(runs, run => run.cards.pickedFromOffers[cardId] ?? 0);
  const played = sum(runs, run => run.cards.played[cardId] ?? 0);
  const finalDecks = sum(runs, run => Number(run.cards.inFinalDeck.includes(cardId)));
  const winDecks = sum(runs, run => Number(run.cards.wonWithCard.includes(cardId)));
  const pickRate = ratio(pickedFromOffers, offered);
  const winRateInDeck = ratio(winDecks, finalDecks);
  const winRateDelta = winRateInDeck === null ? null : winRateInDeck - baseline;
  const flags = [];
  // Small observed deltas are triage signals, not causal estimates. Margin
  // epsilon handles exact percentage-point thresholds in binary floats.
  const eps = 1e-12;
  if (draftPool && ((finalDecks >= 12 && pickRate >= 0.12 && winRateDelta >= 0.12 - eps) ||
    (finalDecks >= 8 && winRateDelta >= 0.25 - eps))) flags.push('OP candidate');
  if (draftPool && ((finalDecks >= 12 && winRateDelta <= -0.12 + eps) || (offered >= 20 && pickRate <= 0.03) ||
    (finalDecks >= 10 && played / finalDecks <= 0.15))) flags.push('Weak/Trap candidate');
  return { cardId, name: def.name, type: def.type, rarity: def.rarity, offered, picked, pickedFromOffers, pickRate, played, playsPerRun: ratio(played, runs.length),
    finalDecks, winDecks, winRateInDeck, winRateDelta, flags };
}

function cardGroups(runs, heroId) {
  const baselineWinRate = ratio(wins(runs).length, runs.length);
  const group = (pool, cards, floor = null) => ({ heroId, pool, floor, attempts: runs.length, baselineWinRate,
    cards: cards.map(def => auditCard(def, runs, baselineWinRate, pool !== 'non-draft')) });
  return [group('class', getHeroClass(heroId).classCards), ...worldFloors.map(floor =>
    group('world', registry.find(pack => pack.floor === floor).pools.cards, floor)),
    group('non-draft', [...registry.flatMap(pack => pack.pools?.extraCards ?? []), ...STATUS_CARDS, ...CURSE_CARDS])];
}

function encounterRows(runs) {
  const keyOf = ({ floor, nodeType, encounterId }) => `${floor}/${nodeType}/${encounterId}`;
  const fights = new Map();
  for (const { floor, pools } of registry) {
    if (!pools) continue;
    for (const [nodeType, definitions] of [['combat', pools.enemies.normal], ['elite', pools.enemies.elite], ['boss', pools.enemies.boss]]) {
      for (const { id, name } of definitions) {
        const encounter = { floor, nodeType, encounterId: id, encounterName: name };
        fights.set(keyOf(encounter), { encounter, rows: [] });
      }
    }
  }
  for (const { encounters, maxHp } of runs) {
    for (const fight of encounters) {
      if (!fight.won && !fight.diedHere) continue;
      const key = keyOf(fight);
      if (!fights.has(key)) fights.set(key, { encounter: fight, rows: [] });
      fights.get(key).rows.push({ ...fight, maxHp });
    }
  }
  return [...fights.values()].map(({ encounter: { encounterId, encounterName, floor, nodeType }, rows }) => {
    const deaths = sum(rows, fight => Number(fight.diedHere));
    const deathRate = ratio(deaths, rows.length);
    const avgHpLostRatio = mean(rows, fight => fight.hpLost / fight.maxHp);
    const flags = [];
    if (rows.length >= 5) {
      const limits = { combat: [0.22, 0.28, 0.045], elite: [0.32, 0.38, 0.065], boss: [0.48, 0.48, 0.09] }[nodeType];
      if (deathRate >= limits[0] || avgHpLostRatio >= limits[1]) flags.push('Overtuned spike');
      if (deaths === 0 && avgHpLostRatio <= limits[2]) flags.push('Undertuned pushover');
    }
    return { encounterId, encounterName, floor, nodeType, fights: rows.length, deaths, deathRate,
      avgHpLost: mean(rows, fight => fight.hpLost), avgHpLostRatio, avgTurns: mean(rows, fight => fight.turns), flags };
  }).sort((a, b) => a.floor - b.floor || ['combat', 'elite', 'boss'].indexOf(a.nodeType) -
    ['combat', 'elite', 'boss'].indexOf(b.nodeType) || a.encounterId.localeCompare(b.encounterId, 'en'));
}

function adoption(winners, heroId) {
  const classCards = sum(winners, run => run.deckOrigins.class);
  const worldCards = sum(winners, run => worldFloors.reduce((total, floor) => total + run.deckOrigins.world[floor], 0));
  return { heroId, winningDecks: winners.length, averageCounts: {
    starter: mean(winners, run => run.deckOrigins.starter), class: ratio(classCards, winners.length),
    world: Object.fromEntries(worldFloors.map(floor => [floor, mean(winners, run => run.deckOrigins.world[floor])])),
  }, classShare: ratio(classCards, classCards + worldCards), worldShare: ratio(worldCards, classCards + worldCards) };
}

export function aggregateEpisodes(episodes) {
  const heroes = [...new Set(episodes.map(run => run.heroId))];
  const completed = episodes.filter(valid);
  const winnerRuns = wins(episodes);
  const heroRuns = (runs, hero) => runs.filter(run => run.heroId === hero);
  const winRateMatrix = heroes.flatMap(heroId => {
    const runs = heroRuns(episodes, heroId);
    return [...new Set(runs.map(run => run.botId))].map(botId => matrixRow(runs.filter(run => run.botId === botId), heroId, botId));
  });
  return { totals: { attempts: episodes.length, wins: winnerRuns.length,
    defeats: completed.length - winnerRuns.length, crashes: sum(winRateMatrix, row => row.crashes),
    softlocks: sum(winRateMatrix, row => row.softlocks) },
  winRateMatrix, cardAudit: heroes.flatMap(hero => cardGroups(heroRuns(completed, hero), hero)),
  encounterLethality: encounterRows(completed), adoptionSummary: [...heroes.map(hero => adoption(heroRuns(winnerRuns, hero), hero)),
    adoption(winnerRuns, 'all')], failures: episodes.filter(run => !valid(run)).map(({ seed, heroId, botId, outcome, error }) =>
    ({ seed, heroId, botId, outcome, ...(error === undefined ? {} : { error }) })) };
}

const number = (value, digits = 1) => value === null ? '—' : value.toFixed(digits);
const percent = value => value === null ? '—' : `${number(value * 100)}%`;
const delta = value => value === null ? '—' : `${value > 0 ? '+' : ''}${number(100 * value)} pp`;
const cell = value => String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
const table = (headers, rows) => [headers, headers.map(() => '---'), ...rows].map(row => `| ${row.map(cell).join(' | ')} |`).join('\n');

export function formatMarkdown(report) {
  const { totals, winRateMatrix, cardAudit, encounterLethality, adoptionSummary } = report;
  const sections = ['# Multi-AI Balance Testing Arena',
    `${totals.attempts} attempts · ${totals.wins} wins · ${totals.defeats} defeats · ${totals.crashes} crashes · ${totals.softlocks} softlocks`,
    '## 1. Hero × Bot Win-Rate Matrix',
    table(['Hero', 'Bot', 'Wins / Attempts', 'Win %', 'F21', 'F22', 'F23', 'Victory', 'Avg Winner HP', 'Avg Lowest HP %', 'Avg Battles Won',
      'Avg Turns', 'Avg ms/run', 'Crashes', 'Softlocks'], winRateMatrix.map(row => [row.heroId, row.botId, `${row.wins}/${row.attempts}`,
      percent(row.winRate), ...worldFloors.map(floor => row.reach[floor]), row.reach.victory, number(row.avgWinnerHp), percent(row.avgLowestHpRatio),
      number(row.avgBattlesWon), number(row.avgTurns), number(row.avgMsPerRun), row.crashes, row.softlocks])),
    '## 2. Card Strength Audit',
    'Class and World Specialty pools are audited separately for each hero across completed runs. Pick % uses only reward/shop picks; Picked also includes event and Altar gains. Non-draft cards are listed separately without draft balance flags; Status cards never appear in final decks. Win-rate delta is against the hero’s completed-run baseline. Flags are heuristics, not causal evidence: later-floor cards are only available to runs that get there.'];
  for (const group of cardAudit) {
    const pool = { class: 'Class pool', world: `F${group.floor} World Specialty pool`, 'non-draft': 'Special, Status and Curse cards' };
    sections.push(`### ${group.heroId} · ${pool[group.pool]} (baseline ${percent(group.baselineWinRate)}, n=${group.attempts})`,
      table(['Card (ID)', 'Offered', 'Picked', 'Pick %', 'Plays/run', 'Final Decks', 'Win % in Deck', 'Win-Rate Delta', 'Flags'], group.cards.map(card =>
        [`${card.name} (${card.cardId})`, card.offered, card.picked, percent(card.pickRate), number(card.playsPerRun, 2), card.finalDecks,
          percent(card.winRateInDeck), delta(card.winRateDelta), card.flags.join(', ')])));
  }
  sections.push('## 3. Encounter / Elite / Boss Lethality & HP-Drain',
    'HP drain is net HP lost during the fight, floored at zero. Death rates are for routed fights, not all possible encounters. Flags require at least five completed fights.',
    table(['Floor', 'Type', 'Encounter (ID)', 'Fights', 'Avg HP Lost', 'Avg Turns', 'Death Rate %', 'Flags'], encounterLethality.map(row =>
      [row.floor, row.nodeType, `${row.encounterName} (${row.encounterId})`, row.fights, number(row.avgHpLost), number(row.avgTurns),
        percent(row.deathRate), row.flags.join(', ')])),
    '## 4. Class vs World Specialty 50/50 Adoption Summary',
    'Winning decks only. Shares compare Class and World Specialty copies, excluding starters. 50/50 is the reference, not the expected result of an individual deck.',
    table(['Hero', 'Winning Decks', 'Avg Starter', 'Avg Class', 'Avg F21 World', 'Avg F22 World', 'Avg F23 World', 'Class Share', 'World Share'],
      adoptionSummary.map(row => [row.heroId, row.winningDecks, number(row.averageCounts.starter), number(row.averageCounts.class),
        ...worldFloors.map(floor => number(row.averageCounts.world[floor])), percent(row.classShare), percent(row.worldShare)])));
  if (report.failures.length) sections.push('### Failed episodes', table(['Seed', 'Hero', 'Bot', 'Outcome', 'Error'], report.failures.map(failure =>
    [failure.seed, failure.heroId, failure.botId, failure.outcome, failure.error ?? ''])));
  return `${sections.join('\n\n')}\n`;
}

export const formatJson = report => `${JSON.stringify(report, null, 2)}\n`;
