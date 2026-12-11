import { isDigVerb, validDigCommand } from './dwarven-vein-dig.js';
import { ARCHIVED_TAVERN_TABLES, PRACTICE_JOBS, TAVERN_TABLES, TAVERN_V1_GAME_IDS } from '../worlds/tavern-tables.js';
import { allowsMinigameAction, minigameArity, openMinigame, playMinigame } from './minigames.js';

const natural = n => Number.isSafeInteger(n) && n >= 0;
const seedIsValid = n => natural(n) && n <= 0xffffffff;
const tableIdIsValid = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
const record = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function createTavernRules(catalog = TAVERN_TABLES, engine = {
  openMinigame, allowsMinigameAction, playMinigame, minigameArity,
}) {
  const descriptors = catalog === TAVERN_TABLES ? [...catalog, ...ARCHIVED_TAVERN_TABLES] : catalog;
  const currentIds = new Set(catalog.map(table => table.gameId));
  const byId = new Map(descriptors.map(table => [table.gameId, table]));
  const empty = () => ({
    schema: 'tavern/1', revision: 0,
    ledger: Object.fromEntries(descriptors.map(({ gameId, metricLabels }) => [gameId, {
      played: 0, finished: 0, abandoned: 0, wins: 0, perfects: 0,
      bests: Object.fromEntries(Object.keys(metricLabels).map(key => [key, null])),
    }])),
    active: null, last: null,
  });

  function step(table, scene, context, command) {
    const [verb, choice] = command;
    const typed = isDigVerb(verb) ? validDigCommand(command, scene?.gameId) :
      command.length === 1 || (command.length === 2 && typeof choice === 'string');
    if (typeof verb !== 'string' || !Object.hasOwn(engine.minigameArity, verb) ||
        command.length !== engine.minigameArity[verb] || !typed ||
        !scene || !engine.allowsMinigameAction(scene, command)) throw new TypeError('Invalid Tavern command');
    const { scene: next, plan } = engine.playMinigame(scene, command, context);
    return { scene: next, receipt: plan?.receipt, table };
  }

  function replay(table) {
    const descriptor = byId.get(table?.gameId);
    if (!descriptor || !record(table, ['tableId', 'gameId', 'seed', 'practiceJobId', 'practiceRules', 'commands']) ||
        !tableIdIsValid(table.tableId) || !seedIsValid(table.seed) || !PRACTICE_JOBS.includes(table.practiceJobId) ||
        table.practiceRules !== 'starter/1' || !Array.isArray(table.commands) ||
        table.commands.length > descriptor.maxCommands) throw new TypeError('Invalid Tavern table');
    const context = { ...descriptor.practiceContext(table.practiceJobId), seed: table.seed,
      source: `tavern/${descriptor.printingId}`, r: 1, col: 0 };
    let result = { table, scene: engine.openMinigame(table.gameId, context) };
    for (const command of table.commands) {
      if (!Array.isArray(command) || Reflect.ownKeys(command).length !== command.length + 1) throw new TypeError('Invalid Tavern command');
      result = step(table, result.scene, context, command);
    }
    return result;
  }

  function open(prior, table) {
    const state = prior ?? empty();
    if (!currentIds.has(table.gameId) || state.active || table.commands.length || table.tableId === state.last?.tableId ||
        table.seed === state.last?.seed) throw new TypeError('Invalid Tavern opening');
    replay(table);
    const gameId = table.gameId, entry = state.ledger[gameId];
    return { ...state, revision: prior ? prior.revision + 1 : 0, active: table,
      ledger: { ...state.ledger, [gameId]: { ...entry, played: entry.played + 1 } } };
  }

  function advance(prior, command) {
    if (!prior?.active) throw new TypeError('Missing active Tavern table');
    const table = { ...prior.active, commands: [...prior.active.commands, command] };
    const { receipt } = replay(table), revision = prior.revision + 1;
    if (!receipt) return { ...prior, revision, active: table };

    const { gameId } = table, entry = { ...prior.ledger[gameId] };
    if (receipt.outcome === 'forfeit') entry.abandoned++;
    else {
      const { win, perfect, bests } = byId.get(gameId).recordFromReceipt(receipt);
      entry.finished++;
      entry.wins += Number(win);
      entry.perfects += Number(perfect);
      entry.bests = Object.fromEntries(Object.entries(entry.bests).map(([key, best]) =>
        [key, bests[key] == null ? best : Math.max(best ?? -Infinity, bests[key])]));
    }
    return { ...prior, revision, active: null, last: table, ledger: { ...prior.ledger, [gameId]: entry } };
  }

  function validate(state) {
    if (!record(state, ['schema', 'revision', 'ledger', 'active', 'last']) || state.schema !== 'tavern/1' ||
        !natural(state.revision) || !state.ledger || typeof state.ledger !== 'object' || Array.isArray(state.ledger) ||
        Object.keys(state.ledger).some(id => !byId.has(id)) ||
        TAVERN_V1_GAME_IDS.some(gameId => byId.has(gameId) && !Object.hasOwn(state.ledger, gameId))) {
      throw new TypeError('Invalid Tavern snapshot');
    }
    // A later release can add an unopened table without rewriting old saves.
    const ledger = { ...empty().ledger, ...state.ledger };
    const active = state.active === null ? null : replay(state.active);
    const last = state.last === null ? null : replay(state.last);
    if ((active && !active.scene) || (last && !last.receipt) ||
        (active && last && (active.table.tableId === last.table.tableId || active.table.seed === last.table.seed))) throw new TypeError('Invalid Tavern phase');

    let played = 0, settled = 0, maxRevision = -1;
    for (const { gameId, metricLabels, recordFromReceipt, maxCommands } of descriptors) {
      const entry = ledger[gameId];
      const counters = ['played', 'finished', 'abandoned', 'wins', 'perfects'];
      if (!record(entry, [...counters, 'bests']) || !counters.every(key => natural(entry[key])) ||
          entry.perfects > entry.wins || entry.wins > entry.finished ||
          entry.played - entry.finished - entry.abandoned !== Number(active?.table.gameId === gameId) ||
          !record(entry.bests, Object.keys(metricLabels)) ||
          !Object.values(entry.bests).every(value => value === null || (entry.finished > 0 && Number.isSafeInteger(value))) ||
          (entry.finished ? !natural(entry.bests.bestGold) : entry.bests.bestGold !== null)) throw new TypeError('Invalid Tavern record');
      played += entry.played;
      settled += entry.finished + entry.abandoned;
      maxRevision += entry.played + (entry.finished + entry.abandoned) * maxCommands;
      if (last?.table.gameId !== gameId) continue;
      if (last.receipt.outcome === 'forfeit') {
        if (!entry.abandoned) throw new TypeError('Missing Tavern abandonment');
      } else {
        const { win, perfect, bests } = recordFromReceipt(last.receipt);
        if (!entry.finished || entry.wins < Number(win) || entry.perfects < Number(perfect) ||
            Object.keys(metricLabels).some(key => bests[key] != null &&
              (entry.bests[key] === null || entry.bests[key] < bests[key]))) throw new TypeError('Missing Tavern result');
      }
    }
    const minRevision = played - 1 + (active?.table.commands.length ?? 0) +
      (last ? last.table.commands.length - 1 : 0) + settled;
    if (!Number.isSafeInteger(played) || played === 0 || Boolean(settled) !== Boolean(last) ||
        state.revision < minRevision || state.revision > maxRevision + (active?.table.commands.length ?? 0)) throw new TypeError('Invalid Tavern revision');
    return { ...state, ledger };
  }

  return Object.freeze({ open, advance, replay, validate });
}

export const tavernRules = createTavernRules();
