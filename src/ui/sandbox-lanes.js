import { cupPairForGameId, cupPairForPrintingId, isCupGameId, isCupPrintingId } from '../engine/cup-version.js';
import { SANDBOX_DEAL_RULES_V2, SANDBOX_SCHEMA_V2 } from '../engine/sandbox-deal.js';
import { SANDBOX_MIX_RULES_V2, SANDBOX_MIX_SCHEMA_V2 } from '../engine/custom-run.js';
import { deepFreeze } from '../engine/types.js';
import { MINIGAME_PRINTINGS } from '../worlds/minigame-printings.js';
import { getTravelerJob, TRAVELER_JOBS } from '../worlds/traveler-jobs.js';
import { sandboxTranslator } from './sandbox-pool-copy.js';
import { applyCupVersion, canStartMix, canStartSandbox, DEFAULT_CUP_GAME_ID, initialPool, minigamePrintingsFor,
  poolCupIssue, poolCupPrintingId } from './sandbox-pool-view.js';

const text = (en, zh) => ({ en, 'zh-CN': zh });
const forge = MINIGAME_PRINTINGS.find(printing => printing.id === 'minigame/forge-overheat/v1');
const mouth = text('Kiln Mouth', '炉口');

// Use sandboxText(label, locale) for all labels, including disabledReason.
// The encounter and site names are already their short formal names.
export const SANDBOX_LANES = deepFreeze([
  {
    id: 'try-deck', title: text('Try a deck', '试一套牌'),
    example: text('Warrior starter', '战士起手'), shortExample: getTravelerJob('warrior').name,
    hero: 'warrior', printingId: null,
  },
  {
    id: 'practice-encounter', title: text('Practice an encounter', '练一场遭遇'),
    example: forge.title, shortExample: forge.title,
    hero: 'warrior', printingId: forge.id,
  },
  {
    id: 'build-route', title: text('Build a route', '自建路线'),
    example: mouth, shortExample: mouth,
    hero: 'rogue', printingId: null,
  },
]);

export function newDraft(lane) {
  const defaults = SANDBOX_LANES.find(entry => entry.id === lane);
  if (!defaults) throw new RangeError('Unknown sandbox lane');
  return {
    lane, hero: defaults.hero, seedText: '', pool: structuredClone(initialPool()),
    cupGameId: DEFAULT_CUP_GAME_ID,
    lab: { mechanicIds: [], openingSamples: false, curseStress: false },
    mix: { enabled: false, jobIds: TRAVELER_JOBS.map(job => job.id).sort(), includeLocal: true },
    printingId: defaults.printingId,
  };
}

// Create once per mount. Selection, locale and expert visibility live in the host.
export function createLaneDrafts() {
  return Object.fromEntries(SANDBOX_LANES.map(({ id }) => [id, newDraft(id)]));
}

function refusalKey(pool, mix, instantPlaytest) {
  if (!canStartMix(mix)) return 'needJob';
  if (instantPlaytest || canStartSandbox(pool)) return null;
  return pool.normal.length ? 'needBoss' : pool.boss.length ? 'needNormal' : 'needBoth';
}

const versionCopy = {
  version: text('Choose a cup table version.', '请选择酒桌版本。'),
  mismatch: text('Cup table version does not match the selected cup ticket.', '酒桌版本与所选酒桌票不一致。'),
  pool: text('The encounter pool is invalid.', '遭遇池无效。'),
  ticket: text('The encounter pool contains an invalid ticket.', '遭遇池含有无效票。'),
  duplicate: text('The encounter pool repeats a ticket.', '遭遇池存在重复票。'),
  cups: text('Select only one cup table version.', '只能选择一个酒桌版本。'),
  mines: text('Select only one mining version.', '只能选择一个矿道版本。'),
};

// Refresh the creation-boundary choice. Only an existing cup ticket is swapped;
// a cup-free draft keeps its pool untouched and tracks cupGameId on its own.
export function setCupVersion(draft, cupGameId) {
  const pair = cupPairForGameId(cupGameId);
  draft.cupGameId = pair.gameId;
  draft.pool = applyCupVersion(draft.pool, pair.gameId);
  if (isCupPrintingId(draft.printingId)) draft.printingId = pair.printingId;
  return draft;
}

// Pass the host's { state, recovery, failed } before opening the confirmation.
// Leave seed resolution, run identity and persistence to the confirmed start.
export function projectStart(draft, { state, recovery, failed } = {}) {
  const { lane, hero, seedText, lab, mix, printingId } = draft;
  const instantPlaytest = lane === 'practice-encounter' || printingId !== null;
  const cupGameId = isCupGameId(draft.cupGameId) ? draft.cupGameId : null;
  // Direct play offers exactly the projected table set for the chosen version.
  const validPrinting = Boolean(cupGameId) &&
    minigamePrintingsFor(cupGameId).some(printing => printing.id === printingId);
  const pool = instantPlaytest
    ? { normal: [], elite: [], event: validPrinting ? [printingId] : [], boss: [] }
    : draft.pool;

  let disabledReason = null;
  if (failed) disabledReason = text('Storage unavailable. Cannot start.', '存档不可用，无法开局。');
  else if (!cupGameId) disabledReason = versionCopy.version;
  else if (instantPlaytest && !validPrinting) {
    disabledReason = text('Choose an available practice encounter.', '请选择可试玩的遭遇。');
  } else if (!instantPlaytest) {
    const issue = poolCupIssue(pool);
    const cup = issue ? null : poolCupPrintingId(pool);
    if (issue) disabledReason = versionCopy[issue];
    else if (cup && cupPairForPrintingId(cup).gameId !== cupGameId) disabledReason = versionCopy.mismatch;
  }
  if (!disabledReason) {
    const key = refusalKey(pool, mix, instantPlaytest);
    if (key) disabledReason = text(sandboxTranslator('en')(key), sandboxTranslator('zh')(key));
  }

  return deepFreeze(structuredClone({
    lane, hero, seedText, pool, lab, mix, printingId, instantPlaytest, cupGameId,
    schema: mix.enabled ? SANDBOX_MIX_SCHEMA_V2 : SANDBOX_SCHEMA_V2,
    rules: mix.enabled ? SANDBOX_MIX_RULES_V2 : SANDBOX_DEAL_RULES_V2,
    needsReplaceConfirm: Boolean(state || recovery), canStart: !disabledReason, disabledReason,
  }));
}
