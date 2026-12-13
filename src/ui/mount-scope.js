// Only transient work belongs here. Atomic writes retain their own lifetime.
export function createMountScope() {
  const controller = new AbortController();
  const { signal } = controller;
  const pending = new Set();

  function own(cleanup) {
    const release = () => {
      if (pending.delete(release)) cleanup();
    };
    pending.add(release);
    if (signal.aborted) release();
    return release;
  }

  function schedule(request, cancel, fn) {
    if (signal.aborted) return () => {};
    const id = request(time => {
      if (pending.delete(release)) fn(time);
    });
    const release = own(() => cancel(id));
    return release;
  }

  return {
    signal, own,
    listen(target, type, fn, opts) {
      if (!signal.aborted) target.addEventListener(type, fn, opts);
      return own(() => target.removeEventListener(type, fn, opts));
    },
    timeout: (fn, ms) => schedule(cb => setTimeout(cb, ms), id => clearTimeout(id), fn),
    raf: fn => schedule(cb => requestAnimationFrame(cb), id => cancelAnimationFrame(id), fn),
    abort() {
      if (signal.aborted) return;
      controller.abort();
      for (const release of [...pending].reverse()) {
        try { release(); } catch (error) { console.error(error); }
      }
    },
  };
}
