export const DRAG_THRESHOLD = 24;
export const QUICK_COMMIT_THRESHOLD = 56;
export const idleGesture = () => ({ mode: 'idle', selectedId: null });

const play = (card, hit) => ({ type: 'PLAY_CARD', cardInstanceId: card.id,
  targetId: ['none', 'all-enemies'].includes(card.targetMode) ? null : hit });
const canDrop = (card, id) => card?.playable && card.legalTargets.includes(id);
const canQuickCommit = card => card?.playable && card.legalTargets.length > 0 &&
  (card.legalTargets.length === 1 || card.targetMode === 'all-enemies');

// Pure input reducer. A hit is a target ID, not a DOM element. Only a completed
// tap or drop produces a command; nothing here changes the run.
export function stepGesture(gesture, input, { cards, directNodes = [] }) {
  const stay = (next = gesture, action = null) => ({ gesture: next, action });
  const byId = id => cards.find(card => card.id === id);
  const select = id => stay({ ...idleGesture(), selectedId: id });
  const commit = action => stay(idleGesture(), action);
  const tap = id => {
    const card = byId(id);
    if (!card) return select(null);
    if (card.playable && card.repeatable && gesture.selectedId === id) {
      return commit(play(card, card.legalTargets[0] ?? null));
    }
    return select(id);
  };
  if (input.type === 'clear') return select(null);
  if (input.type === 'down') {
    if (gesture.mode !== 'idle' || !byId(input.cardId)) return stay();
    const { x, y, pointerId, cardId } = input;
    return stay({ ...gesture, mode: 'pressed', start: { x, y }, point: { x, y }, pointerId, cardId, moved: false });
  }
  if (gesture.mode !== 'idle') {
    if (input.pointerId !== gesture.pointerId) return stay();
    if (input.type === 'cancel') return select(null);
    if (input.type !== 'move' && input.type !== 'up') return stay();
    const card = byId(gesture.cardId);
    const { x, y, hit } = input;
    const rise = gesture.start.y - y;
    const quick = canQuickCommit(card);
    const legalHit = canDrop(card, hit);
    const dragging = gesture.mode === 'dragging' || (card?.playable && (rise > DRAG_THRESHOLD || (quick && legalHit)));
    const moved = gesture.moved || Math.hypot(x - gesture.start.x, y - gesture.start.y) > DRAG_THRESHOLD;
    // Evaluate the final sample too: a release may cross either side of the threshold.
    let activeId = null;
    if (dragging && legalHit) activeId = hit;
    else if (dragging && quick && rise >= QUICK_COMMIT_THRESHOLD) activeId = card.legalTargets[0];
    const armed = activeId !== null;
    if (gesture.mode === 'rejected') return input.type === 'up' ? select(gesture.cardId) : stay();
    if (card?.cost === null && !card.playable && rise > DRAG_THRESHOLD) {
      const next = input.type === 'up' ? select(card.id) : stay({ ...gesture, mode: 'rejected', selectedId: card.id });
      return { ...next, rejectedId: card.id };
    }
    if (input.type === 'up') {
      if (dragging) return armed ? commit(play(card, activeId)) : select(null);
      return moved || input.onCard === false ? select(null) : tap(gesture.cardId);
    }
    return stay({ ...gesture, mode: dragging ? 'dragging' : 'pressed', point: { x, y }, activeId, armed, moved });
  }
  if (input.type === 'tap-card') return tap(input.cardId);
  if (input.type === 'tap-target') {
    const id = input.targetId;
    if (directNodes.includes(id)) return commit({ type: 'SELECT_NODE', nodeId: id });
    const card = byId(gesture.selectedId);
    return canDrop(card, id) ? commit(play(card, id)) : select(null);
  }
  return stay();
}

export function dropStates(gesture, { cards }) {
  const card = cards.find(card => card.id === (gesture.mode === 'dragging' ? gesture.cardId : gesture.selectedId));
  const allActive = gesture.armed && card?.targetMode === 'all-enemies';
  return Object.fromEntries((card?.playable ? card.legalTargets : [])
    .map(id => [id, allActive || id === gesture.activeId ? 'active' : 'valid']));
}

export function bindInteraction(root, { getContext, onChange, onAction, onReject }) {
  let gesture = idleGesture();
  let capturedCard = null;
  let suppressClick = null;
  const run = input => {
    const next = stepGesture(gesture, input, getContext());
    if (next.gesture !== gesture) {
      gesture = next.gesture;
      onChange(gesture);
    }
    if (next.rejectedId) onReject?.(next.rejectedId);
    if (next.action) onAction(next.action);
  };
  const point = event => ({ x: event.clientX, y: event.clientY, pointerId: event.pointerId });
  const targetAt = ({ x, y }) => root.ownerDocument.elementFromPoint(x, y)?.closest('[data-target-id]') ?? null;
  root.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || gesture.mode !== 'idle') return;
    suppressClick = null;
    const card = event.target.closest('[data-card-id]');
    if (!card) return;
    card.setPointerCapture(event.pointerId);
    capturedCard = card;
    run({ type: 'down', cardId: card.dataset.cardId, ...point(event) });
  });
  const release = () => {
    const card = capturedCard;
    capturedCard = null;
    if (card?.hasPointerCapture(gesture.pointerId)) card.releasePointerCapture(gesture.pointerId);
  };
  const track = (event, type) => {
    if (gesture.mode === 'idle' || event.pointerId !== gesture.pointerId) return;
    const pos = point(event);
    const rect = capturedCard?.getBoundingClientRect();
    // Allow a small slip at the edge of the card without selecting on a swipe.
    const onCard = rect && pos.x >= rect.left - 8 && pos.x <= rect.right + 8 &&
      pos.y >= rect.top - 8 && pos.y <= rect.bottom + 8;
    if (type === 'up' || type === 'cancel') {
      suppressClick = gesture.cardId;
      release();
    }
    run({ type, ...pos, hit: targetAt(pos)?.dataset.targetId, onCard });
  };
  root.addEventListener('pointermove', event => track(event, 'move'));
  root.addEventListener('pointerup', event => track(event, 'up'));
  root.addEventListener('pointercancel', event => track(event, 'cancel'));
  root.addEventListener('lostpointercapture', event => {
    if (capturedCard === event.target) track(event, 'cancel');
  });
  root.addEventListener('click', event => {
    const card = event.target.closest('[data-card-id]');
    if (card) {
      // Pointer-up already processed the gesture. Keyboard/AT clicks still work.
      if (event.detail > 0 && suppressClick === card.dataset.cardId) return;
      run({ type: 'tap-card', cardId: card.dataset.cardId });
    } else {
      const target = event.target.closest('[data-target-id]');
      if (target) run({ type: 'tap-target', targetId: target.dataset.targetId });
      else if (!event.target.closest('dialog, [data-control="locale"]')) clear();
    }
  });
  function clear() {
    if (capturedCard) suppressClick = gesture.cardId;
    release();
    run({ type: 'clear' });
  }
  root.ownerDocument.addEventListener('click', event => {
    if (!root.contains(event.target) && (gesture.selectedId || gesture.mode !== 'idle')) clear();
  });
  root.ownerDocument.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !root.querySelector('dialog[open]') && (gesture.selectedId || gesture.mode !== 'idle')) {
      event.preventDefault();
      clear();
    }
  });
  return { clear };
}
