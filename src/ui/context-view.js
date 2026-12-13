import { esc } from './components/primitives.js';

// E4.3 context rails. Everything here is read-only: the projection already
// holds public text from the same drawer sources. These rails never add a
// control, a live region or a second submit/claim/end action.
const QUERY = '(min-width: 960px) and (min-height: 600px)';

const copy = {
  source: {
    selected: ['已选 / 瞄准', 'Selected / aimed'],
    focus: ['键盘焦点', 'Keyboard focus'],
    hover: ['鼠标悬停', 'Pointer hover'],
    static: ['静态说明', 'Static guidance'],
  },
  rail: { left: ['路线', 'Route'], right: ['详情', 'Details'] },
  scroll: ['可滚动 · 聚焦后用方向键查看', 'Scrollable · focus and use arrow keys'],
  log: ['最近变化', 'Recent changes'],
};

const zh = locale => locale === 'zh' || locale === 'zh-CN';
const clean = value => typeof value === 'string' ? value.trim() : '';
const texts = value => (Array.isArray(value) ? value : []).map(clean).filter(Boolean);
const sourceOf = value => Object.hasOwn(copy.source, value) ? value : 'static';

function railBody(side, rail, locale) {
  const localized = zh(locale);
  const title = clean(rail?.title) || copy.rail[side][localized ? 0 : 1];
  const lines = texts(rail?.lines);
  const log = side === 'right' ? texts(rail?.log) : [];
  const logTitle = clean(rail?.logTitle) || copy.log[localized ? 0 : 1];
  const source = sourceOf(rail?.source);
  const mark = side === 'right'
    ? `\n    <p class="context-rail-source" data-context-source="${source}">${
      esc(copy.source[source][localized ? 0 : 1])}</p>`
    : '';
  const history = side === 'right' && log.length
    ? `\n  <section class="context-rail-log">
    <h3 class="context-rail-log-title">${esc(logTitle)}</h3>
    <ul class="context-rail-log-lines">${log.map(item => `<li>${esc(item)}</li>`).join('')}</ul>
  </section>`
    : '';
  return `
  <section class="context-rail-section">
    <h2 class="context-rail-title">${esc(title)}</h2>${mark}
    <ul class="context-rail-lines">${lines.map(item => `<li>${esc(item)}</li>`).join('')}</ul>
  </section>${history}`;
}

function railAttributes(side, projection) {
  const host = clean(projection?.host);
  const revision = Number.isSafeInteger(projection?.revision)
    ? ` data-context-revision="${projection.revision}"` : '';
  return ` class="context-rail context-rail-${side}" data-context-rail="${side}"` +
    (host ? ` data-context-host="${esc(host)}"` : '') + revision;
}

// Pure markup for both rails; the mount reuses railBody for in-place updates.
export function renderContextRailsMarkup(projection, locale = 'en') {
  return ['left', 'right'].map(side =>
    `<aside${railAttributes(side, projection)}>${railBody(side, projection?.[side], locale)}</aside>`).join('');
}

// Mount beside #game. The module never writes to gameRoot: it only inserts two
// sibling <aside> rails, mirrors projection text into their own innerHTML and
// removes them wholesale below the breakpoint or on dispose.
export function mountContextRails({ gameRoot, window: win = globalThis.window, signal } = {}) {
  if (!gameRoot?.parentNode) throw new TypeError('Context rails need an attached gameRoot');
  const doc = gameRoot.ownerDocument ?? win?.document ?? globalThis.document;
  if (typeof doc?.createElement !== 'function') throw new TypeError('Context rails need a document');

  const left = doc.createElement('aside');
  const right = doc.createElement('aside');
  for (const [side, rail] of [['left', left], ['right', right]]) {
    rail.className = `context-rail context-rail-${side}`;
    rail.setAttribute('data-context-rail', side);
    rail.hidden = true;
  }

  let disposed = !!signal?.aborted;
  let active = false;
  let attached = false;
  let modal = false;
  let projection = null;
  let localeOverride;
  let frame = null;
  const cleanup = [];

  const api = { update, setModal, isActive: () => active && !disposed, dispose };
  if (disposed) return api;

  const media = win?.matchMedia?.(QUERY);

  function listen(target, type, handler) {
    if (!target?.addEventListener) return;
    target.addEventListener(type, handler);
    cleanup.push(() => target.removeEventListener?.(type, handler));
  }

  function locale() {
    if (localeOverride) return localeOverride;
    return clean(doc.documentElement?.lang) || clean(doc.lang) || 'en';
  }

  function matches() {
    if (media) return media.matches === true;
    return (Number(win?.innerWidth) || 0) >= 960 && (Number(win?.innerHeight) || 0) >= 600;
  }

  function removeNode(node) {
    if (node.parentNode) node.parentNode.removeChild(node);
  }

  // The rails have no opener of their own; hand focus back to the stage when a
  // breakpoint change pulls the focused rail out from under the user.
  function releaseFocus() {
    const focused = doc.activeElement;
    if (!focused || (!left.contains?.(focused) && !right.contains?.(focused))) return;
    if (typeof gameRoot.focus === 'function') gameRoot.focus({ preventScroll: true });
    if (doc.activeElement === focused) focused.blur?.();
  }

  function applyModal() {
    for (const rail of [left, right]) {
      rail.inert = modal;
      if (modal) rail.setAttribute('aria-hidden', 'true');
      else rail.removeAttribute('aria-hidden');
    }
  }

  function railLabel(side) {
    const localized = zh(locale());
    const title = clean(projection?.[side]?.title) || copy.rail[side][localized ? 0 : 1];
    return title + ' · ' + copy.scroll[localized ? 0 : 1];
  }

  // Only an actually overflowing rail becomes a named, focusable scroll region.
  function measure(side, rail) {
    if (!attached || rail.hidden) return;
    if (Number(rail.scrollHeight) > Number(rail.clientHeight)) {
      rail.setAttribute('tabindex', '0');
      rail.setAttribute('aria-label', railLabel(side));
    } else {
      rail.removeAttribute('tabindex');
      rail.removeAttribute('aria-label');
    }
  }

  function paint() {
    if (disposed || !active) return;
    if (!projection) {
      for (const rail of [left, right]) {
        rail.innerHTML = '';
        rail.hidden = true;
      }
      return;
    }
    for (const [side, rail] of [['left', left], ['right', right]]) {
      const host = clean(projection.host);
      if (host) rail.setAttribute('data-context-host', host);
      else rail.removeAttribute('data-context-host');
      if (Number.isSafeInteger(projection.revision)) {
        rail.setAttribute('data-context-revision', String(projection.revision));
      } else rail.removeAttribute('data-context-revision');
      rail.innerHTML = railBody(side, projection[side], locale());
      rail.hidden = false;
      measure(side, rail);
    }
  }

  // Rapid projections coalesce into one frame; hosts without rAF paint inline.
  function schedule() {
    if (frame || disposed || !active) return;
    const raf = win?.requestAnimationFrame;
    if (typeof raf !== 'function') {
      paint();
      return;
    }
    const token = {};
    const id = raf.call(win, () => {
      if (frame?.token !== token) return;
      frame = null;
      paint();
    });
    frame = { token, id };
  }

  function cancelFrame() {
    if (!frame) return;
    const { id } = frame;
    frame = null;
    win?.cancelAnimationFrame?.(id);
  }

  function attach() {
    if (attached || disposed) return;
    const parent = gameRoot.parentNode;
    if (!parent) return;
    parent.insertBefore(left, gameRoot.nextSibling ?? null);
    parent.insertBefore(right, left.nextSibling ?? null);
    attached = true;
    applyModal();
  }

  function detach() {
    if (!attached) return;
    releaseFocus();
    removeNode(left);
    removeNode(right);
    attached = false;
  }

  function sync() {
    if (disposed) return;
    const next = matches();
    if (next === active) {
      if (active) {
        measure('left', left);
        measure('right', right);
      }
      return;
    }
    active = next;
    if (active) {
      attach();
      paint();
    } else {
      cancelFrame();
      detach();
    }
  }

  function update(next, nextLocale) {
    if (disposed) return;
    projection = next ?? null;
    if (nextLocale !== undefined) localeOverride = nextLocale;
    if (active) schedule();
  }

  function setModal(open) {
    if (disposed) return;
    modal = open === true;
    applyModal();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelFrame();
    for (const release of cleanup.splice(0).reverse()) {
      try { release(); } catch (error) { console.error(error); }
    }
    detach();
    projection = null;
    active = false;
  }

  listen(win, 'resize', sync);
  if (media?.addEventListener) listen(media, 'change', sync);
  listen(signal, 'abort', dispose);
  sync();
  return api;
}
