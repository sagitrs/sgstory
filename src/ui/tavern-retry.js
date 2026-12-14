import { tavernRules } from '../engine/tavern.js';
import { deepFreeze } from '../engine/types.js';

const metadata = { retry: true, badge: '复盘 · 不计分 / Replay · Unscored', keptGain: 0 };
const disposed = deepFreeze({ ...metadata, disposed: true, table: null, view: null, receipt: null,
  originalReceipt: null, commands: [], stepCount: 0, diverged: false });

export function assertFreshTavernTable(next, previousLast) {
  if (!next || (previousLast && (next.seed === previousLast.seed || next.tableId === previousLast.tableId))) {
    throw new TypeError('Expected a fresh Tavern table');
  }
  return next;
}

function project(table, originalReceipt, diverged) {
  const { scene, receipt } = tavernRules.replay(table);
  return deepFreeze({ ...metadata, disposed: false, table, view: scene?.view ?? null, receipt: receipt ?? null,
    originalReceipt, commands: table.commands, stepCount: table.commands.length, diverged });
}

// Pass the host's active table at admission and abort the scope on navigation,
// storage invalidation or pagehide. No official state is read by this module.
export function beginRetry(last, { active = null, signal, isStale } = {}) {
  if (active != null) throw new TypeError('Active Tavern table');
  if (signal?.aborted || isStale?.()) throw new Error('Stale Tavern retry');
  const { receipt } = tavernRules.replay(last);
  if (!receipt) throw new TypeError('Expected a completed Tavern table');

  let path = last.commands.map(command => [...command]);
  let current = project({ ...last, commands: [] }, receipt, false);
  let token = Symbol(), pending = false;
  const accepted = new WeakSet();

  function dispose() {
    if (current.disposed) return;
    current = disposed;
    path = token = null;
    signal?.removeEventListener('abort', dispose);
  }

  function read() {
    if (!current.disposed && (signal?.aborted || isStale?.())) dispose();
    return current;
  }

  // Bind getToken() at render time to reject delayed events even when a
  // repeated verb (e.g. another coal) would still be legal on the new board.
  function step(command, expected = token) {
    if (pending) throw new Error('Tavern retry step in progress');
    pending = true;
    try {
      const before = read();
      if (before.disposed || expected !== token) throw new Error('Stale Tavern retry');
      if (before.receipt) throw new Error('Completed Tavern retry');
      if (accepted.has(command)) throw new Error('Duplicate Tavern command');
      if (!Array.isArray(command) || Reflect.ownKeys(command).length !== command.length + 1) {
        throw new TypeError('Invalid Tavern command');
      }
      const original = path[before.stepCount];
      const move = [...command];
      const diverged = before.diverged || original?.length !== move.length ||
        move.some((value, index) => value !== original[index]);
      const next = project({ ...before.table, commands: [...before.commands, move] }, before.originalReceipt, diverged);
      if (read().disposed) throw new Error('Stale Tavern retry');
      accepted.add(command);
      token = Symbol();
      current = next;
      return current;
    } finally {
      pending = false;
    }
  }

  signal?.addEventListener('abort', dispose, { once: true });
  return Object.freeze({ read, step, dispose, isActive: () => !read().disposed,
    getToken: () => read().disposed ? null : token });
}
