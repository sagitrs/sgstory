import { deepFreeze } from '../engine/types.js';
import { MINIGAME_PRINTINGS } from '../worlds/minigame-printings.js';
import { getTravelerJob, TRAVELER_JOBS } from '../worlds/traveler-jobs.js';
import { sandboxTranslator } from './sandbox-pool-copy.js';
import { canStartMix, canStartSandbox, initialPool } from './sandbox-pool-view.js';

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

// Pass the host's { state, recovery, failed } before opening the confirmation.
// Leave seed resolution, run identity and persistence to the confirmed start.
export function projectStart(draft, { state, recovery, failed } = {}) {
  const { lane, hero, seedText, lab, mix, printingId } = draft;
  const instantPlaytest = lane === 'practice-encounter' || printingId !== null;
  const validPrinting = MINIGAME_PRINTINGS.some(printing => printing.id === printingId);
  const pool = instantPlaytest
    ? { normal: [], elite: [], event: validPrinting ? [printingId] : [], boss: [] }
    : draft.pool;

  let disabledReason = null;
  if (failed) disabledReason = text('Storage unavailable. Cannot start.', '存档不可用，无法开局。');
  else if (instantPlaytest && !validPrinting) {
    disabledReason = text('Choose an available practice encounter.', '请选择可试玩的遭遇。');
  } else {
    const key = refusalKey(pool, mix, instantPlaytest);
    if (key) disabledReason = text(sandboxTranslator('en')(key), sandboxTranslator('zh')(key));
  }

  return deepFreeze(structuredClone({
    lane, hero, seedText, pool, lab, mix, printingId, instantPlaytest,
    needsReplaceConfirm: Boolean(state || recovery), canStart: !disabledReason, disabledReason,
  }));
}
