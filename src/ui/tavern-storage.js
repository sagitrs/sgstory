import { tavernRules } from '../engine/tavern.js';
import { openKeyedCoordinatedSlot, openKeyedSlot, waitForSaveTurn } from './storage.js';

export const TAVERN_KEY = 'sgstory.tavern.v1';

export function randomTable(gameId, practiceJobId, last, random = words => globalThis.crypto.getRandomValues(words)) {
  const tableId = [...random(new Uint32Array(4))].map(word => word.toString(16).padStart(8, '0')).join('');
  const word = new Uint32Array(1);
  let seed;
  do { [seed] = random(word); } while (seed === last?.seed);
  return { tableId, gameId, seed, practiceJobId, practiceRules: 'starter/1', commands: [] };
}

export const tavernCodec = Object.freeze({
  decode(raw) {
    if (raw === null) return { run: { state: null } };
    try {
      const { revision, snapshot, ...extra } = JSON.parse(raw);
      if (Object.keys(extra).length || typeof revision !== 'string' || !/^[a-f0-9]{32}$/.test(revision) ||
          typeof snapshot !== 'string') throw new TypeError('Invalid Tavern envelope');
      return { run: { state: tavernRules.validate(JSON.parse(snapshot)) } };
    } catch { return { run: { state: null, recovery: true } }; }
  },
  encode(state) {
    const snapshot = JSON.stringify(tavernRules.validate(state));
    const revision = [...globalThis.crypto.getRandomValues(new Uint32Array(4))]
      .map(word => word.toString(16).padStart(8, '0')).join('');
    return JSON.stringify({ revision, snapshot });
  },
});

function bytes(storage) {
  try { return storage.getItem(TAVERN_KEY); } catch { return undefined; }
}

export async function readTavern(storage, barrier = waitForSaveTurn) {
  let raw = bytes(storage);
  while (raw !== undefined) {
    const turn = await barrier(TAVERN_KEY, { requireCoordinator: true });
    if (turn.status !== 'ready') break;
    const live = bytes(storage);
    if (raw === live) return { ...turn, raw, ...tavernCodec.decode(raw).run };
    raw = live;
  }
  return { status: 'failed', state: null };
}

async function checkedSlot(storage, pinned, admit) {
  if (pinned.status !== 'ready') return { commit: async () => ({ status: 'failed' }) };
  if (bytes(storage) !== pinned.raw) return { commit: async () => ({ status: 'stale' }) };
  const slot = await admit({ raw: pinned.raw, generation: pinned.generation });
  const prior = slot.run.state;
  return {
    close: slot.close,
    async commit(action) {
      if (bytes(storage) !== pinned.raw) return { status: 'stale' };
      if (slot.run.recovery || pinned.recovery) return { status: 'recovery' };
      if (slot.unavailable) return { status: slot.rejected ? 'stale' : 'failed' };
      if (action.revision !== (prior?.revision ?? null) || action.tableId !== (prior?.active?.tableId ?? null) ||
          action.commandCount !== (prior?.active?.commands.length ?? null)) return { status: 'stale' };
      let state;
      try {
        state = action.kind === 'open' ? tavernRules.open(prior, action.table) :
          action.kind === 'command' ? tavernRules.advance(prior, action.command) : null;
        if (!state) return { status: 'failed' };
      } catch { return { status: 'failed' }; }
      const status = await slot.commit(state);
      if (status !== 'saved') return { status };
      return { status, state, raw: slot.raw, generation: slot.generation };
    },
  };
}

export const openTavernSlot = (storage, pinned) =>
  checkedSlot(storage, pinned, admission => openKeyedSlot(storage, TAVERN_KEY, tavernCodec, admission));
export const openCoordinatedTavernSlot = (storage, exclusive, pinned) =>
  checkedSlot(storage, pinned, admission => openKeyedCoordinatedSlot(storage, exclusive, TAVERN_KEY, tavernCodec, admission));
