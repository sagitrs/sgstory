export const DRAG_THRESHOLD = 24;
export const QUICK_COMMIT_THRESHOLD = 56;
export const idleGesture = () => ({ mode: 'idle', selectedId: null });

const play = (card, hit) => ({ type: 'PLAY_CARD', cardInstanceId: card.id,
  targetId: ['none', 'all-enemies'].includes(card.targetMode) ? null : hit });
const canDrop = (card, id) => card?.playable && card.legalTargets.includes(id);
const canQuickCommit = card => card?.playable && !card.explicitTarget && card.legalTargets.length > 0 &&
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
    const { x, y, hit, overSettings } = input;
    if (overSettings && input.type === 'up') return select(null);
    const rise = gesture.start.y - y;
    const quick = canQuickCommit(card);
    const legalHit = canDrop(card, hit);
    const moved = gesture.moved || Math.hypot(x - gesture.start.x, y - gesture.start.y) > DRAG_THRESHOLD;
    const dragging = gesture.mode === 'dragging' || (card?.playable &&
      (card.explicitTarget ? moved : rise > DRAG_THRESHOLD || (quick && legalHit)));
    // Evaluate the final sample too: a release may cross either side of the threshold.
    let activeId = null;
    if (dragging && legalHit) activeId = hit;
    else if (!overSettings && dragging && quick && rise >= QUICK_COMMIT_THRESHOLD) activeId = card.legalTargets[0];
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
    return stay({ ...gesture, mode: dragging ? 'dragging' : 'pressed', point: { x, y }, activeId, armed, moved,
      ...(card?.explicitTarget && { hoveredId: hit }) });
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

// Arc supplies getQuickTarget(card) -> targetId | null and getRevisionToken()
// (alias getSessionToken) -> opaque campaign/revision string. Alternatively
// return { targetId, token } together. Render a standalone confirm-target button
// with data-confirm-card, data-confirm-target and data-confirm-token (alias
// data-revision). Without a live token only press-to-release stability is known.
export function bindInteraction(root, { getContext, onChange, onAction, onReject, onInspectActor, onUnavailableTarget,
  cancelOnSecondContact, isBlocked, inputBlocked = isBlocked, getQuickTarget, getSessionToken, getRevisionToken = getSessionToken, signal }) {
  let disposed = !!signal?.aborted;
  const removers = [];
  function listen(target, type, handler, capture = false) {
    if (disposed) return;
    target.addEventListener(type, handler, capture);
    removers.push(() => target.removeEventListener(type, handler, { capture }));
  }
  let gesture = idleGesture();
  let capturedCard = null;
  let capturedId;
  let suppressClick = false;
  let buttonPress = null;
  let activatingConfirm = null;
  let lastEndTurnTap = null;
  const turnRepeatMs = 300;
  const tapSelector = 'button:is([data-target-id], [data-control]):enabled';
  const confirmSelector = '[data-control="confirm-target"]';
  const resolveConfirm = (button, expected) => {
    if (!getQuickTarget || gesture.mode !== 'idle' || !gesture.selectedId || inputBlocked?.() ||
        button.dataset.cardId !== undefined || button.dataset.targetId !== undefined ||
        !root.contains(button) || !button.isConnected || button.matches(':disabled, [aria-disabled="true"]')) return null;
    const card = getContext().cards.find(card => card.id === gesture.selectedId);
    if (!card?.playable || card.targetMode !== 'single-enemy' || card.legalTargets.length !== 1) return null;
    const quick = getQuickTarget(card);
    const targetId = typeof quick === 'string' ? quick : quick?.targetId;
    const { confirmCard, confirmTarget, confirmToken, revision } = button.dataset;
    const live = getRevisionToken ? getRevisionToken() : quick?.token;
    if (getRevisionToken && live == null) return null;
    const token = live == null ? confirmToken ?? revision : String(live);
    if (!targetId || !canDrop(card, targetId) ||
        (confirmCard !== undefined && confirmCard !== card.id) ||
        (confirmTarget !== undefined && confirmTarget !== targetId) ||
        (confirmToken !== undefined && confirmToken !== token) ||
        (revision !== undefined && revision !== token) ||
        (quick?.token != null && String(quick.token) !== token)) return null;
    if (expected && (expected.button !== button || expected.cardId !== card.id ||
        expected.targetId !== targetId || expected.token !== token)) return null;
    return { button, cardId: card.id, targetId, token };
  };
  const run = input => {
    const next = stepGesture(gesture, input, getContext());
    if (next.gesture !== gesture) {
      gesture = next.gesture;
      onChange(gesture);
    }
    if (disposed) return;
    if (next.rejectedId) onReject?.(next.rejectedId);
    if (next.action) onAction(next.action);
  };
  const point = event => ({ x: event.clientX, y: event.clientY, pointerId: event.pointerId });
  const tapTarget = target => {
    const id = target.dataset.targetId;
    if (!gesture.selectedId && target.matches('.actor')) onInspectActor?.(id);
    else {
      const selected = getContext().cards.find(card => card.id === gesture.selectedId);
      if (selected?.explicitTarget && !canDrop(selected, id) && onUnavailableTarget) onUnavailableTarget(selected.id, id);
      else run({ type: 'tap-target', targetId: id });
    }
  };
  const doc = root.ownerDocument;
  const hitAt = event => doc.elementFromPoint ? doc.elementFromPoint(event.clientX, event.clientY) : event.target;
  const withinPress = (event, press) => Math.hypot(event.clientX - press.x, event.clientY - press.y) <= DRAG_THRESHOLD;
  const cancelConfirm = () => {
    buttonPress = null;
    suppressClick = true;
  };
  listen(doc, 'pointerdown', event => {
    if (buttonPress?.confirm && event.pointerId !== buttonPress.pointerId) {
      cancelConfirm();
      return;
    }
    if (cancelOnSecondContact && !event.isPrimary && (capturedCard || buttonPress)) clear();
    if (event.isPrimary && event.button === 0 && gesture.mode === 'idle') {
      // A press blocked while saving may synthesize its click after the
      // transaction settles. Don't carry that activation into the new UI.
      suppressClick = root.contains(event.target) && !!inputBlocked?.();
    }
  }, true);
  listen(root, 'pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || gesture.mode !== 'idle') return;
    const confirm = event.target.closest(confirmSelector);
    if (confirm) {
      const snapshot = !suppressClick && resolveConfirm(confirm);
      buttonPress = snapshot ? { button: confirm, confirm: snapshot, ...point(event) } : null;
      return;
    }
    const card = event.target.closest('[data-card-id]');
    if (!card) {
      const button = event.target.closest(tapSelector);
      buttonPress = button ? { button, ...point(event) } : null;
      return;
    }
    buttonPress = null;
    lastEndTurnTap = null;
    card.setPointerCapture(event.pointerId);
    capturedCard = card;
    capturedId = event.pointerId;
    run({ type: 'down', cardId: card.dataset.cardId, ...point(event) });
  });
  const release = () => {
    const card = capturedCard;
    capturedCard = null;
    if (card?.hasPointerCapture(capturedId)) card.releasePointerCapture(capturedId);
  };
  const track = (event, type) => {
    if (gesture.mode === 'idle' || event.pointerId !== gesture.pointerId) return;
    // A capture can be revoked between input samples. Never commit the final
    // sample just because lostpointercapture has not reached this listener.
    if (type !== 'cancel' && !capturedCard?.hasPointerCapture(event.pointerId)) type = 'cancel';
    const pos = point(event);
    const rect = capturedCard?.getBoundingClientRect();
    // Allow a small slip at the edge of the card without selecting on a swipe.
    const onCard = rect && pos.x >= rect.left - 8 && pos.x <= rect.right + 8 &&
      pos.y >= rect.top - 8 && pos.y <= rect.bottom + 8;
    if (type === 'up' || type === 'cancel') {
      suppressClick = true;
      release();
    }
    const underPointer = hitAt(event);
    // Like Settings, the confirm control also excludes distance-only flicks.
    const overControl = underPointer?.closest('[data-control="settings"]') ||
      (getQuickTarget && underPointer?.closest(confirmSelector));
    run({ type, ...pos, hit: underPointer?.closest('[data-target-id]')?.dataset.targetId, onCard,
      overSettings: !!overControl });
  };
  // Mouse pointers can leave the root without implicit capture. Once a
  // sample leaves the control, coming back cannot restore the press.
  if (getQuickTarget) {
    listen(doc, 'pointermove', event => {
      const press = buttonPress;
      if (press?.confirm && press.pointerId === event.pointerId &&
          (!withinPress(event, press) || hitAt(event)?.closest(confirmSelector) !== press.button ||
           !resolveConfirm(press.button, press.confirm))) cancelConfirm();
    }, true);
    listen(doc, 'pointerup', event => {
      if (buttonPress?.confirm && buttonPress.pointerId === event.pointerId && !root.contains(event.target)) cancelConfirm();
    }, true);
    listen(doc, 'pointercancel', event => {
      if (buttonPress?.confirm && buttonPress.pointerId === event.pointerId) cancelConfirm();
    }, true);
  }
  listen(root, 'pointermove', event => track(event, 'move'));
  listen(root, 'pointerup', event => {
    if (gesture.mode !== 'idle') return track(event, 'up');
    const press = buttonPress;
    if (press?.pointerId !== event.pointerId) return;
    buttonPress = null;
    // Native touch clicks can be swallowed immediately after a captured drag.
    // Activate the same button on a matching up sample; keyboard/AT still uses click.
    suppressClick = true;
    if (press.confirm && !resolveConfirm(press.button, press.confirm)) return;
    if (withinPress(event, press) && hitAt(event)?.closest(tapSelector) === press.button) {
      if (!!press.confirm !== (press.button.dataset.control === 'confirm-target')) return;
      // End Turn is rendered at the same position for the next turn. A rapid
      // second activation at that spot belongs to the initial double-tap.
      if (press.button.dataset.control === 'end-turn') {
        const tap = { ...point(event), time: event.timeStamp };
        if (lastEndTurnTap && tap.time - lastEndTurnTap.time < turnRepeatMs &&
            Math.hypot(tap.x - lastEndTurnTap.x, tap.y - lastEndTurnTap.y) <= DRAG_THRESHOLD) return;
        lastEndTurnTap = tap;
      } else lastEndTurnTap = null;
      // Capture listeners can update the presentation before root bubble.
      activatingConfirm = press.confirm;
      try { press.button.click(); }
      finally { activatingConfirm = null; }
    }
  });
  listen(root, 'pointercancel', event => {
    if (buttonPress?.pointerId === event.pointerId) buttonPress = null;
    track(event, 'cancel');
  });
  listen(doc, 'lostpointercapture', event => {
    if (buttonPress?.confirm && buttonPress.pointerId === event.pointerId) cancelConfirm();
    if (capturedCard === event.target) track(event, 'cancel');
  });
  listen(doc, 'mousedown', event => {
    // A compatibility mouse event after a committed touch must not steal
    // focus from the newly opened modal, even if its click is suppressed.
    if (suppressClick) event.preventDefault();
  }, true);
  listen(doc, 'click', event => {
    // Pointer-up may have replaced the target or opened a dialog beneath the finger.
    // Prevent repeat actions, including default activation of a retargeted button.
    if (event.detail > 0 && suppressClick) {
      suppressClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  listen(root, 'click', event => {
    const confirm = event.target.closest(confirmSelector);
    if (confirm) {
      // Physical clicks require a validated pointerup. Both button.click()
      // and native keyboard/assistive activations have detail zero.
      if (event.detail > 0) return;
      const current = resolveConfirm(confirm, activatingConfirm);
      if (current) run({ type: 'tap-target', targetId: current.targetId });
      return;
    }
    const card = event.target.closest('[data-card-id]');
    if (card) {
      run({ type: 'tap-card', cardId: card.dataset.cardId });
    } else {
      const target = event.target.closest('[data-target-id]');
      if (gesture.mode !== 'idle') return;
      if (target) {
        if (!target.disabled) tapTarget(target);
      } else if (!event.target.closest('dialog, .sold') &&
        !['locale', 'details', 'settings', 'prev', 'next', 'combat-sound', 'combat-info'].includes(event.target.closest('[data-control]')?.dataset.control)) clear();
    }
  });
  function clear() {
    if (disposed) return;
    if (capturedCard || buttonPress) suppressClick = true;
    buttonPress = null;
    release();
    run({ type: 'clear' });
  }
  listen(doc, 'click', event => {
    // A control may have replaced itself during this same bubbling click.
    if (!event.composedPath().includes(root) && (gesture.selectedId || gesture.mode !== 'idle')) clear();
  });
  const cancelPointer = () => { if (capturedCard || buttonPress) clear(); };
  listen(doc, 'visibilitychange', () => { if (doc.hidden) cancelPointer(); });
  listen(doc, 'freeze', cancelPointer);
  listen(doc.defaultView, 'blur', cancelPointer);
  listen(doc, 'keydown', event => {
    if (event.key === 'Enter' && event.repeat && root.contains(event.target)) event.preventDefault();
    if (event.key === 'Escape' && !event.defaultPrevented && !root.querySelector('dialog[open]') && (gesture.selectedId || gesture.mode !== 'idle')) {
      event.preventDefault();
      clear();
    }
  });
  function dispose() {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener('abort', dispose);
    for (const remove of removers.splice(0)) remove();
    buttonPress = activatingConfirm = null;
    release();
    gesture = idleGesture();
  }
  if (!disposed) signal?.addEventListener('abort', dispose, { once: true });
  return { clear, dispose, cancelCapture: () => { if (capturedCard || buttonPress?.confirm) clear(); } };
}
