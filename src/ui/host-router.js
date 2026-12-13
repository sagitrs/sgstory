import { createMountScope } from './mount-scope.js';
import { CAMP_HREF, isHostLink, resolveHostRoute } from './portal-routes.js';

const legacy = mode => mode === 'classic' || mode === 'kiln';
const camp = route => route?.mode === 'worlds' && route.hash === '#camp';
const names = {
  worlds: ['Story', '故事'], tavern: ['Tavern', '酒馆'], custom: ['Sandbox', '沙盘'],
  classic: ['Classic', '旧版冒险'], kiln: ['Kiln', '窑炉'],
};

// Copy just the public UI fields. In particular, never serialize host state.
function snapshot(route, ui = {}) {
  return {
    routeKey: route.routeKey,
    focusKey: typeof ui.focusKey === 'string' ? ui.focusKey : null,
    expandedKeys: Array.isArray(ui.expandedKeys) ? ui.expandedKeys.filter(k => typeof k === 'string') : [],
    scrollByPanel: Object.fromEntries(Object.entries(ui.scrollByPanel ?? {}).filter(([, n]) => Number.isFinite(n))),
  };
}

function restore(root, ui, announce) {
  for (const node of root.querySelectorAll('details[data-expand-key]')) {
    if (ui?.expandedKeys.includes(node.dataset.expandKey)) node.open = true;
  }
  for (const node of root.querySelectorAll('[data-panel-key]')) {
    node.scrollTop = ui?.scrollByPanel[node.dataset.panelKey] ?? 0;
  }
  const target = ui?.focusKey && [...root.querySelectorAll('[data-focus-key], [data-control]')]
    .find(node => (node.dataset.focusKey ?? node.dataset.control) === ui.focusKey && !node.disabled);
  const heading = root.querySelector('h1');
  if (!target && heading) heading.tabIndex = -1;
  (target || heading || root).focus({ preventScroll: true });
  if (!target && ui?.focusKey) announce(heading?.textContent ?? '');
}

// base is the captured deployment directory URL. prepareHost returns inactive
// stylesheet links and a fresh #game element (or trusted inner HTML).
export function createHostRouter({
  prepareHost, pin, release, publishContext, reverify = () => true, onSuspend, onTransition,
  window: win = window, base = new URL('./', win.location.href),
  root = win.document.getElementById('game'),
}) {
  const { document, history, location } = win;
  const lifetime = createMountScope();
  const build = pin?.buildId ?? pin;
  const lang = document.documentElement.lang.startsWith('zh') ? 1 : 0;
  const resolve = href => resolveHostRoute(href, base, location.href);
  const entries = [];
  const key = () => Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  let active, current, pending, suppressed, queued, notice, focus;
  let navSeq = 0;
  let locked = false;
  let redirect;
  let started = false;

  function show(message, retry) {
    notice?.remove();
    notice = document.createElement('div');
    notice.setAttribute('role', retry ? 'alert' : 'status');
    notice.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:grid;place-content:center;background:#14151c;color:white;padding:1rem';
    notice.textContent = message;
    if (retry) {
      const button = document.createElement('button');
      button.textContent = lang ? '重试' : 'Retry';
      button.onclick = retry;
      notice.append(button);
      if (active) notice.style.inset = 'auto 0 0';
    }
    document.body.append(notice);
    if (retry && !active) notice.firstElementChild?.focus();
  }

  function unlock() {
    root.inert = false;
    focus?.focus({ preventScroll: true });
    focus = null;
  }

  function save(ui) {
    if (!active || !current) return;
    current.ui = ui ?? snapshot(current.route, active.host.snapshotUI());
    if (history.state?.routeKey === current.route.routeKey) {
      history.replaceState({ ...current.ui, pin: build }, '', current.route.href);
    }
  }

  function record(entry, push) {
    if (push) entries.length = entry.index;
    entries[entry.index] = current = entry;
    const { routeKey, href } = entry.route;
    history[push ? 'pushState' : 'replaceState']({ ...entry.ui, routeKey, pin: build }, '', href);
  }

  function rollback(pop) {
    if (pop && current && pop.index !== current.index && entries[pop.index] === pop) {
      suppressed = current.route.routeKey;
      pending.restoring = true;
      history.go(current.index - pop.index);
    } else {
      if (pop && current) record(current, false);
      unlock();
    }
  }

  async function retire() {
    const old = active;
    active = null;
    old?.cancel();
    await old?.host.dispose();
  }

  // Hosts may canonicalize during mount/refresh. Defer that replacement until
  // ownership is established, and let an actual traversal take precedence.
  function hostNavigate(scope, href, options) {
    if (scope.signal.aborted) return Promise.resolve(false);
    const target = resolve(href);
    if (locked && options?.replace && target && isHostLink(target)) {
      if (target.href !== current.route.href) redirect = target;
      return Promise.resolve(true);
    }
    return navigate(href, options);
  }

  async function install(prepared, route, seq, controller) {
    await retire();
    if (seq !== navSeq) return;
    const { template, styles = [], mount } = prepared;
    const next = typeof template === 'string' ? document.createElement('div') : template;
    if (typeof template === 'string') {
      next.innerHTML = template;
      next.className = route.mode === 'custom' ? 'worlds custom' : route.mode;
      if (route.mode === 'custom') next.dataset.era = '';
    }
    next.id = 'game';
    next.dataset.testid = 'game';
    next.tabIndex = -1;
    next.inert = true;
    root.replaceWith(next);
    root = next;
    const scope = createMountScope();
    const cancel = lifetime.own(() => scope.abort());
    try {
      for (const style of styles) {
        style.media = 'all';
        scope.own(() => { style.media = 'not all'; });
      }
      const host = await mount({
        root, route, pin, scope, release,
        navigate: (href, options) => hostNavigate(scope, href, options),
        publishContext: value => { if (!scope.signal.aborted) publishContext?.(value); },
      });
      if (scope.signal.aborted) await host.dispose();
      else {
        scope.own(() => controller.abort());
        active = { host, scope, cancel };
      }
    } catch (error) {
      cancel();
      throw error;
    }
  }

  async function change(target, { pop, replace = false, persisted = false, force = false } = {}) {
    if (lifetime.signal.aborted || suppressed) return false;
    if (locked) {
      if (pop || persisted) queued = () => change(target, { pop, persisted });
      return false;
    }
    if (pending?.href === target.href && !pop && !persisted) return false;
    const seq = ++navSeq;
    pending?.controller.abort();
    const controller = new AbortController();
    const { signal } = controller;
    pending = { controller, href: target.href, popKey: pop?.route.routeKey, traversal: !!pop };
    const stale = () => seq !== navSeq || signal.aborted;
    const push = !!current && !pop && !replace && target.href !== current.route.href;
    const routeKey = pop?.route.routeKey ?? (push ? null : current?.route.routeKey) ?? key();
    const route = { ...target, routeKey };
    const entry = pop ?? {
      route, index: (current?.index ?? 0) + Number(push),
      predecessor: push ? current.route.routeKey : current?.predecessor,
    };
    const previous = current;
    const retry = () => {
      if (suppressed || seq !== navSeq) return;
      if (pop && previous === current && current !== pop && entries[pop.index] === pop) {
        root.inert = true;
        history.go(pop.index - current.index);
        return;
      }
      return change(target, { replace: current === entry || replace, persisted, force: true });
    };
    if (active) notice?.remove();
    focus ??= document.activeElement;
    const label = camp(route) ? ['Camp', '营地'][lang] : names[route.mode][lang];
    let handoff = false;
    let ui;
    const busy = lifetime.timeout(() => {
      if (stale() || handoff) return;
      show(label + '…');
      if (active) {
        notice.style.inset = 'auto 0 0';
        notice.style.pointerEvents = 'none';
      }
    }, 600);
    try {
      if (pop || persisted) {
        if (active) ui = root.inert && current.ui ? current.ui : snapshot(current.route, active.host.snapshotUI());
        root.inert = true;
      }
      if (persisted) {
        const valid = await reverify({ pin, route, signal });
        if (stale()) return false;
        if (valid === false) throw new Error('Reverification failed');
      }
      const cross = current && (legacy(current.route.mode) || legacy(route.mode)) && current.route.mode !== route.mode;
      const reload = !active || force || current.route.mode !== route.mode;
      const prepared = reload && !cross ? await prepareHost(route.mode, pin, signal) : null;
      if (stale()) return false;
      if (active && !persisted) {
        ui ??= snapshot(current.route, active.host.snapshotUI());
        root.inert = true;
        const allowed = await active.host.canLeave(route);
        if (stale()) return false;
        if (!allowed) {
          notice?.remove();
          rollback(pop);
          return false;
        }
      }
      save(ui);
      if (entry !== current && current?.route.href === route.href && !pop) entry.ui = current.ui;
      if (cross) {
        const url = new URL(route.href);
        if (build) url.pathname = new URL('r/' + encodeURIComponent(build) + '/' + route.mode + '.html', base).pathname;
        location[replace ? 'replace' : 'assign'](url.href);
        unlock();
        return true;
      }
      locked = handoff = true;
      root.inert = true;
      const start = performance.now();
      if (reload) show(label);
      if (!pop || history.state?.routeKey !== routeKey || location.href !== route.href) record(entry, push);
      else current = entry;
      if (reload) await install(prepared, route, seq, controller);
      else await active.host.refresh(route, { persisted, ui: entry.ui });
      if (stale()) return false;
      // Force layout while the independent transition surface is still painted.
      root.getBoundingClientRect();
      notice?.remove();
      root.inert = false;
      focus = null;
      restore(root, entry.ui, text => {
        const status = document.createElement('span');
        status.setAttribute('role', 'status');
        status.style.cssText = 'position:absolute;clip-path:inset(50%)';
        root.append(status);
        status.textContent = text;
        active.scope.timeout(() => status.remove(), 1500);
      });
      onTransition?.({ route, duration: performance.now() - start });
      return true;
    } catch {
      if (stale()) return false;
      redirect = null;
      if (!handoff && !persisted) rollback(pop);
      if (handoff && active) await retire().catch(error => console.error(error));
      if (seq !== navSeq) return false;
      show(lang ? '载入失败' : 'Unable to load ' + names[route.mode][lang], retry);
      if (handoff && previous && !active) {
        const back = document.createElement('button');
        back.textContent = lang ? '返回' : 'Return';
        back.onclick = () => change(previous.route, { replace: true, force: true, persisted: true });
        notice.append(back);
      }
      return false;
    } finally {
      busy();
      if (seq === navSeq) {
        if (!handoff || !active) controller.abort();
        pending = null;
        locked = false;
        const resume = queued;
        const next = redirect;
        queued = redirect = null;
        if (resume) resume();
        else if (next) await change(next, { replace: true });
      }
    }
  }

  function navigate(href, { replace = false, returnToCamp = false } = {}) {
    if (locked || suppressed || root.inert || lifetime.signal.aborted) return Promise.resolve(false);
    if (returnToCamp) {
      const prior = entries[current?.index - 1];
      if (camp(prior?.route) && current.predecessor === prior.route.routeKey &&
          current.route.routeKey === history.state?.routeKey &&
          current.route.href === location.href && !pending) {
        save();
        focus = document.activeElement;
        root.inert = true;
        history.back();
        return Promise.resolve(true);
      }
      href = CAMP_HREF;
    }
    const target = resolve(href);
    return target && isHostLink(target) ? change(target, { replace }) : Promise.resolve(false);
  }

  function traverse() {
    const target = resolve(location.href);
    if (!target) return;
    const found = entries.find(e => e.route.routeKey === history.state?.routeKey && e.route.href === target.href);
    if (suppressed) {
      if (found?.route.routeKey !== suppressed) return;
      suppressed = null;
      return unlock();
    }
    if (found && found === current && (!pending || pending.restoring)) return;
    if (!queued && pending?.href === target.href && (locked ||
        (pending.traversal && (!found || pending.popKey === found.route.routeKey)))) return;
    // A manually typed fragment creates a native entry without our state.
    const pop = found ?? { index: (current?.index ?? -1) + 1, route: { ...target, routeKey: key() } };
    if (!found) {
      entries.length = pop.index;
      entries.push(pop);
      history.replaceState({ routeKey: pop.route.routeKey, pin: build }, '', target.href);
    }
    void change(target, { pop });
  }

  function click(event) {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.target.closest?.('a[href]');
    if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download') || link.relList?.contains('external')) return;
    const target = resolve(link.href);
    if (!target || !isHostLink(target)) return;
    event.preventDefault();
    void navigate(target.href, { returnToCamp: camp(target) && !camp(current?.route) });
  }

  function start() {
    if (started || lifetime.signal.aborted) return Promise.resolve(false);
    if ('scrollRestoration' in history) {
      const prior = history.scrollRestoration;
      history.scrollRestoration = 'manual';
      lifetime.own(() => { history.scrollRestoration = prior; });
    }
    started = true;
    lifetime.listen(document, 'click', click);
    lifetime.listen(win, 'popstate', traverse);
    lifetime.listen(win, 'hashchange', traverse);
    lifetime.listen(win, 'pagehide', () => onSuspend?.());
    lifetime.listen(document, 'freeze', () => onSuspend?.());
    lifetime.listen(win, 'pageshow', event => {
      if (event.persisted) {
        const target = resolve(location.href);
        const pop = entries.find(e => e.route.routeKey === history.state?.routeKey && e.route.href === target?.href);
        if (target) void change(target, { persisted: true, pop, replace: true });
      }
    });
    const initial = new URL(location.href);
    if (build) {
      const prefix = new URL('r/' + encodeURIComponent(build) + '/', base);
      if (initial.href.startsWith(prefix.href)) {
        initial.pathname = new URL('./', base).pathname + initial.pathname.slice(prefix.pathname.length);
      }
    }
    const target = resolve(initial.href);
    if (!target) throw new Error('Unknown host entry');
    return change(target, { replace: true });
  }

  return {
    start, navigate,
    get navSeq() { return navSeq; },
    get route() { return current?.route; },
    safeForUpdate: () => !pending && !root.inert && !!active && active.host.safeForUpdate(),
    async dispose() {
      if (lifetime.signal.aborted) return;
      ++navSeq;
      pending?.controller.abort();
      lifetime.abort();
      notice?.remove();
      await retire();
    },
  };
}
