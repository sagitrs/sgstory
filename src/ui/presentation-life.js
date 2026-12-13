const idleMs = 30_000;

// Hosts publish each overlay independently, in the same turn as its open/close.
// Call activity() for actual actions that don't originate in a captured input.
export function mountPresentationLife({ root, signal, audio, now = Date.now }) {
  const doc = root.ownerDocument ?? globalThis.document;
  const view = doc.defaultView ?? globalThis;
  const motion = view.matchMedia?.('(prefers-reduced-motion: reduce)');
  const covers = new Set();
  const cleanup = [];
  let deadline = now() + idleMs;
  let timer, state, visual, reduced;
  let disposed = false, frozen = false, away = false;

  function hidden() {
    return away || frozen || doc.hidden || doc.visibilityState === 'hidden';
  }

  function publish() {
    clearTimeout(timer);
    timer = undefined;
    const remaining = deadline - now();
    const next = disposed ? 'disposed' : hidden() ? 'hidden' : covers.size ? 'covered'
      : remaining <= 0 ? 'idle' : 'active';
    // While blocked, the next lifecycle event checks the original deadline.
    if (next === 'active') timer = setTimeout(publish, remaining);
    const reduce = Boolean(motion?.matches);
    const paint = reduce && next !== 'hidden' && next !== 'disposed' ? 'reduced' : next;
    if (state === next && visual === paint && reduced === reduce) return;
    state = next;
    visual = paint;
    reduced = reduce;
    root.dataset.lifeReduced = String(reduced);
    root.dataset.lifeVisual = visual;
    root.dataset.lifeState = state;
    audio?.setAmbientSuspended?.(state !== 'active');
  }

  function activity() {
    if (disposed || hidden()) return;
    deadline = now() + idleMs;
    publish();
  }
  function input(event) {
    if (event.isTrusted === true) activity();
  }
  function setCovered(reason, covered) {
    if (disposed) return;
    if (covered) covers.add(reason);
    else covers.delete(reason);
    publish();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const remove of cleanup) remove();
    covers.clear();
    publish();
  }
  function getState() {
    return { state, visual, reduced, deadline, reasons: [...covers] };
  }

  function listen(target, type, handler, capture = false) {
    if (!target) return;
    target.addEventListener(type, handler, { capture });
    cleanup.push(() => target.removeEventListener(type, handler, { capture }));
  }
  if (signal?.aborted) dispose();
  else {
    for (const type of ['pointerdown', 'keydown', 'scroll']) listen(root, type, input, true);
    listen(doc, 'visibilitychange', publish);
    listen(doc, 'freeze', () => { frozen = true; publish(); });
    listen(doc, 'resume', () => { frozen = false; publish(); });
    listen(view, 'pagehide', () => { away = true; publish(); });
    listen(view, 'pageshow', () => { away = false; publish(); });
    listen(motion, 'change', publish);
    listen(signal, 'abort', dispose);
    publish();
  }
  return { setCovered, activity, dispose, getState };
}
