import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ArchetypeBots } from './bots/archetypes.mjs';
import { NoviceBot } from './bots/novice.mjs';
import { TurnSearchBot } from './bots/turn-search.mjs';
import { runEpisode } from './interface.mjs';
import { aggregateEpisodes, formatJson, formatMarkdown } from './metrics.mjs';

const roster = [NoviceBot, ...ArchetypeBots, TurnSearchBot];
const heroes = ['warrior', 'rogue'];
const aliases = new Map([
  ...roster.map(bot => [bot.id, [bot]]),
  ['archetypes', ArchetypeBots],
  ['search', [TurnSearchBot]],
  ['all', roster],
]);

const options = {
  seeds: { type: 'string', default: '100' },
  'start-seed': { type: 'string', default: '0' },
  heroes: { type: 'string', default: heroes.join(',') },
  bots: { type: 'string', default: 'all' },
  format: { type: 'string', default: 'md' },
  out: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

const usage = `Usage: node tools/balance/run.mjs [options]
  --seeds <N>            Number of seeds per eligible hero/bot pair (default: 100)
  --start-seed <K>       First integer seed (default: 0)
  --heroes <list>        warrior,rogue (default: both)
  --bots <list>          all (default), novice, archetypes, search, or bot IDs
                         (${roster.map(bot => bot.id).join(', ')})
  --format <md|json>     Report format (default: md)
  --out <filepath>       Write report to file and summarize on stdout
  --help                 Show this message
`;

function integer(value, flag, min) {
  if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min) {
    throw new TypeError(`--${flag} must be a safe integer >= ${min}`);
  }
  return Number(value);
}

export function parseArgsForArena(args) {
  // Node treats a separate negative number as a flag; accept both spellings.
  const argv = args.slice();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--start-seed' && /^-\d+$/.test(argv[i + 1] ?? '')) {
      argv.splice(i, 2, `--start-seed=${argv[i + 1]}`);
    }
  }
  const { values } = parseArgs({ args: argv, options });
  if (values.help) return { help: true };
  const seeds = integer(values.seeds, 'seeds', 1);
  const startSeed = integer(values['start-seed'], 'start-seed', Number.MIN_SAFE_INTEGER);
  if (!Number.isSafeInteger(startSeed + (seeds - 1))) throw new RangeError('Seed range exceeds safe integers');
  const selectedHeroes = [...new Set(values.heroes.split(',').map(hero => hero.trim()))];
  for (const hero of selectedHeroes) if (!heroes.includes(hero)) throw new TypeError(`Unknown hero: ${hero}`);
  const bots = [...new Set(values.bots.split(',').flatMap(raw => {
    const id = raw.trim();
    if (!aliases.has(id)) throw new TypeError(`Unknown bot: ${id}`);
    return aliases.get(id);
  }))];
  if (!bots.some(bot => selectedHeroes.some(hero => bot.heroIds.includes(hero)))) {
    throw new TypeError('No eligible hero/bot pairs');
  }
  if (!['md', 'json'].includes(values.format)) throw new TypeError('--format must be md or json');
  if (values.out === '') throw new TypeError('--out must be a nonempty path');
  return { seeds, startSeed, heroes: selectedHeroes, bots, format: values.format, out: values.out };
}

export function runArena({ seeds, startSeed, heroes, bots }) {
  const episodes = [];
  for (const heroId of heroes) {
    for (const bot of bots) {
      if (!bot.heroIds.includes(heroId)) continue;
      for (let i = 0; i < seeds; i++) episodes.push(runEpisode({ seed: startSeed + i, heroId, bot }));
    }
  }
  return episodes;
}

function main(args) {
  const config = parseArgsForArena(args);
  if (config.help) return process.stdout.write(usage);
  const report = { seedRange: { startSeed: config.startSeed, seeds: config.seeds }, ...aggregateEpisodes(runArena(config)) };
  const output = config.format === 'json' ? formatJson(report) : formatMarkdown(report);
  if (!config.out) return process.stdout.write(output);
  mkdirSync(dirname(config.out), { recursive: true });
  writeFileSync(config.out, output);
  const { attempts, wins, crashes, softlocks } = report.totals;
  process.stdout.write(`Wrote ${config.out}: ${wins}/${attempts} wins, ${crashes} crashes, ${softlocks} softlocks.\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`balance: ${error.message}`);
    process.exitCode = 1;
  }
}
