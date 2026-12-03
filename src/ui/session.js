import { createRun, dispatch } from '../engine/run.js';
import { getReachableNodeIds } from '../engine/topology.js';
import { emptyFeedback, pendingReveal } from './feedback.js';
import { HISTORY_LIMIT } from './storage.js';

const active = ['blessing', 'map', 'combat', 'reward', 'event', 'rest', 'treasure', 'shop'];
export const isFinished = phase => phase === 'victory' || phase === 'defeat';

export function runActions(phase) {
  if (phase === 'base') return ['new'];
  if (active.includes(phase)) return ['retry', 'abandon', 'new'];
  if (isFinished(phase)) return ['retry', 'return', 'new'];
  return [];
}

export function parseSeedDraft(value) {
  const text = value.slice(0, 64).trim();
  const number = Number(text);
  return !text ? null : Number.isSafeInteger(number) && String(number) === text ? number : text;
}

// The state object is the attempt token for this asynchronous UI transaction.
// An old control cannot file a receipt after the destination has been published.
export function resetRunSession({ read, save, publish }) {
  let busy = false;
  return async (expected, action, newSeed) => {
    if (busy) return 'blocked';
    const { state, history, feedback } = read();
    if (state !== expected || pendingReveal(feedback) || !runActions(state.phase).includes(action)) return 'blocked';
    busy = true;
    try {
      const filed = isFinished(state.phase) ? dispatch(state, { type: 'RETURN_TO_BASE' }) : null;
      const nextHistory = (filed ? [filed.lastReceipt, ...history] : history).slice(0, HISTORY_LIMIT);
      let next = filed;
      if (action !== 'return') {
        next = createRun({ registry: state.registry, seed: action === 'new' ? newSeed() : state.seed });
        if (action === 'retry') {
          const [nodeId] = getReachableNodeIds(next.graph, next.currentNodeId, next.visitedNodeIds);
          next = dispatch(next, { type: 'EMBARK', nodeId, heroId: state.heroId });
        }
      }
      const nextFeedback = emptyFeedback();
      if (!await save(next, nextHistory, nextFeedback)) return 'failed';
      publish(next, nextHistory, nextFeedback);
      return 'saved';
    } finally {
      busy = false;
    }
  };
}
