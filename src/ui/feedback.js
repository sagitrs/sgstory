// The UI owns presentation policy and a bounded queue, not the engine snapshot.
export const RECENT_LIMIT = 20;
export const emptyFeedback = () => ({ recent: [], pendingId: null });

export function needsReveal({ action, destination, facts }) {
  return action.type === 'CHOOSE_EVENT' && !['defeat', 'reward', 'victory'].includes(destination.phase) &&
    facts.some(fact => fact.identity === 'random' && ['upgrade', 'remove', 'relic', 'card'].includes(fact.operation));
}

export function commitFeedback(feedback, outcome) {
  if (outcome.destination.phase === 'base') return emptyFeedback();
  if (!outcome.facts.length) return feedback;
  const group = { ...outcome, id: (feedback.recent.at(-1)?.id ?? 0) + 1 };
  // No engine action is accepted while the sheet is open. Preserve a pending
  // group even if a future caller appends results without acknowledging it.
  const recent = [...feedback.recent, group];
  if (recent.length > RECENT_LIMIT) recent.splice(recent[0].id === feedback.pendingId ? 1 : 0, 1);
  return { recent, pendingId: feedback.pendingId ?? (needsReveal(group) ? group.id : null) };
}

export const pendingReveal = ({ recent, pendingId }) => recent.find(group => group.id === pendingId);
export const arrivesAt = ({ destination }, state) => destination.floor === state.floor &&
  destination.nodeId === state.currentNodeId && destination.phase === state.phase;
