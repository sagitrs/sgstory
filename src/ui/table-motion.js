import { createMountScope } from './mount-scope.js';
import { mountPresentationLife } from './presentation-life.js';
import { COMBAT_PACE_KEY, normalizeCombatPace } from './combat-pace.js';
import { mountGameAudio } from './audio-bus.js';

const cup = 'kiln-cup-duel/2';
const forge = 'forge-overheat/1';
const dig = 'dwarven-vein-dig/2';
const identity = ['sceneId', 'gameId', 'tableId', 'runId', 'campaignId', 'sourceNodeId', 'route', 'locale'];
const gameOf = data => data?.gameId ?? data?.receipt?.gameId ?? data?.scene?.gameId;
const viewOf = projection => projection?.view ?? projection?.scene?.view ?? projection;
const matches = (a, b) => identity.every(k => a[k] === undefined || b?.[k] === undefined || a[k] === b[k]);
const read = value => typeof value === 'function' ? value() : value;
const command = action => Array.isArray(action) ? action : action?.command ?? [action];

function feasible(before, [verb, arg, cell, rotation = 0]) {
  if (typeof verb !== 'string' || ['select', 'cancel'].includes(verb)) return false;
  if (before?.legal && !before.legal.includes(verb)) return false;
  if (before?.choices?.[verb] && !before.choices[verb].includes(arg)) return false;
  if (before?.targets && ['mg-place', 'mg-blast', 'mg-survey'].includes(verb))
    return before.targets[arg]?.[rotation]?.includes(cell);
  return true;
}

// A cold import may resolve after the host replaces the board. Supply M0 with
// read-only rectangles in its original coordinate space, never live DOM nodes.
function geometry(root) {
  function measure(node) {
    if (!node?.getBoundingClientRect) return null;
    const rect = node.getBoundingClientRect();
    return { getBoundingClientRect: () => rect };
  }
  const board = root.querySelector('[data-cinema]') ?? root;
  const places = Array.from(board.querySelectorAll?.('.tarot > *') ?? [], measure);
  const stage = { ...measure(board), querySelectorAll: () => places };
  const anchors = new Map([['[data-cinema]', stage]]);
  for (const key of ['.pantheon-keeper-art', '[data-stage]', '[data-meter="player"]', '[data-meter="keeper"]',
    '[data-rail]', 'data-art-box', 'data-cup-slot', 'data-tarot-slot']) {
    if (key.startsWith('data-')) {
      for (let i = 0; i < (key === 'data-tarot-slot' ? 5 : 3); i++) {
        const selector = '[' + key + '="' + i + '"]';
        anchors.set(selector, measure(root.querySelector(selector)));
      }
    } else anchors.set(key, measure(root.querySelector(key)));
  }
  return { ...measure(root), querySelector: key => anchors.get(key) };
}

// A Story command can advance to a completely different scene. Only the
// original table's unique audit from this publication may supply its result.
function resultOf(after, id) {
  if (after?.receipt) return after.receipt;
  if (!Array.isArray(after?.receipts)) return;
  const entries = after.receipts.filter(r => r.source === 'tower' && r.kind === 'minigame' &&
    r.data?.gameId === id.gameId && (id.sourceNodeId == null || r.data.sourceNodeId === id.sourceNodeId));
  if (entries.length === 1) return entries[0].data;
}

function maskBoard(root, overlay, owner) {
  const scene = root.querySelector('[data-cinema]');
  if (!scene?.style || scene === overlay || scene.contains?.(overlay)) return;
  const { visibility } = scene.style, { inert } = scene;
  scene.style.visibility = 'hidden';
  scene.inert = true;
  return owner.own(() => {
    scene.style.visibility = visibility;
    scene.inert = inert;
  });
}

function deployment(before, after, facts) {
  const mark = before.deployment, origin = after.origin;
  if (!mark?.key || !origin?.nodeId || !Array.isArray(facts)) return false;
  const { block, energy } = origin.opening ?? {};
  const applied = mark.pick === 'block' ? block === 6 && energy === 0 :
    mark.pick === 'energy' && block === 0 && energy === 1;
  return applied && facts.some(f => f.source === 'story' && f.kind === 'deployed' &&
    f.data?.key === mark.key && f.data.nodeId === origin.nodeId);
}

// The host calls capture before persistence, keeps submit locked while pending,
// then publishes once after saving and rendering the committed resting frame.
// host.current() may expose live identity, route, token and revision. Hosts
// without it cancel on replacement. An actionless publish mounts cold art.
export function mountTablePresentation({ root, overlay = root, host, locale = 'en', pace, audio, life, signal,
  loadCinema = () => import('./table-cinema.js') }) {
  const scope = createMountScope();
  const doc = root.ownerDocument, events = doc.defaultView ?? doc;
  const kind = host?.kind ?? host;
  const current = () => host?.current?.() ?? host ?? {};
  const revisions = new Map();
  let turn, ownedAudio, cachedCinema, revealBoard;
  function storage() {
    try { return events.localStorage; } catch { return undefined; }
  }
  function speed() {
    try { return normalizeCombatPace(read(pace?.pace ?? pace) ?? storage()?.getItem(COMBAT_PACE_KEY)); }
    catch { return 'standard'; }
  }
  function sound(mount = mountGameAudio) {
    try {
      return audio ?? (ownedAudio ??= mount({ events, storage: storage(), signal: scope.signal }));
    } catch { return undefined; }
  }
  function unlock(event) {
    if (event?.isTrusted) {
      try { sound()?.unlock(event); } catch { /* Optional Web Audio. */ }
    }
  }
  function cancel() {
    const old = turn;
    turn = undefined;
    old?.scope.abort();
  }
  function dispose() {
    cachedCinema = undefined;
    revealBoard?.();
    cancel();
    scope.abort();
  }
  if (!life) {
    life = mountPresentationLife({ root, signal: scope.signal, audio });
    scope.own(life.dispose);
  }
  function valid(t) {
    if (turn !== t || t.scope.signal.aborted) return false;
    const state = life.getState(), live = current();
    return root.isConnected !== false && state.state === 'active' && live.routeCommitted !== false &&
      !doc.hidden && t.reduced === state.reduced && t.pace === speed() && t.locale === read(locale) &&
      t.width === root.clientWidth && t.height === root.clientHeight && matches(t, live) &&
      (live.token === undefined || live.token === t.token) &&
      (live.revision === undefined || live.revision === t.revision);
  }
  function check(t = turn) {
    if (!t || t !== turn) return false;
    if (valid(t)) return true;
    cancel();
    return false;
  }
  function getState() {
    check();
    return { ...life.getState(), pending: !!turn?.pending, playing: !!turn?.playing,
      disposed: scope.signal.aborted, revision: turn?.revision };
  }
  function setCovered(reason, open) {
    life.setCovered(reason, open);
    check();
  }
  if (signal) scope.listen(signal, 'abort', dispose, { once: true });
  for (const type of ['pointerdown', 'keydown']) scope.listen(root, type, unlock, { capture: true });
  for (const type of ['resize', 'pagehide', 'pageshow', 'popstate', 'hashchange']) scope.listen(events, type, cancel);
  scope.listen(events, 'storage', e => { if (!e.key || e.key === COMBAT_PACE_KEY) cancel(); });
  scope.listen(doc, 'freeze', cancel);
  scope.listen(doc, 'visibilitychange', () => check());
  const motion = events.matchMedia?.('(prefers-reduced-motion: reduce)');
  if (motion?.addEventListener) scope.listen(motion, 'change', cancel);
  if (events.MutationObserver) {
    const observer = new events.MutationObserver(() => check());
    observer.observe(root, { attributes: true, attributeFilter: ['data-life-state', 'data-life-reduced', 'lang', 'data-pace'] });
    scope.own(() => observer.disconnect());
    // Tavern replaces the entire page on refresh (including BFCache resume),
    // then coalesces its cold publication for 100ms. Keep a replacement board
    // hidden until its own public view arrives. Never reuse the previous deal.
    const page = kind === 'tavern' && root.querySelector('#tavern-page');
    if (page) {
      const boards = new events.MutationObserver(() => {
        revealBoard?.();
        if (turn || doc.hidden) return;
        const scene = page.querySelector('[data-cinema]');
        if (!scene?.querySelector('[data-art-box]')) return;
        const { visibility } = scene.style;
        scene.style.visibility = 'hidden';
        // Fail open if navigation, a dialog or cancellation suppresses publish.
        const clear = scope.timeout(() => revealBoard?.(), 200);
        revealBoard = () => {
          clear();
          scene.style.visibility = visibility;
          revealBoard = undefined;
        };
      });
      boards.observe(page, { childList: true });
      scope.own(() => boards.disconnect());
    }
  }
  if (events.ResizeObserver) {
    const observer = new events.ResizeObserver(() => check());
    observer.observe(root);
    scope.own(() => observer.disconnect());
  }
  if (signal?.aborted) dispose();

  function capture(beforePublic, meta = {}) {
    if (scope.signal.aborted || !['story', 'sandbox', 'tavern'].includes(kind) || meta.signal?.aborted) return null;
    const before = viewOf(beforePublic), live = current();
    const action = meta.action && command(meta.action);
    if (action && !feasible(before, action)) return null;
    const ids = Object.fromEntries(identity.map(k => [k, meta[k] ?? beforePublic?.[k] ?? live[k]]));
    ids.gameId ??= gameOf(beforePublic);
    ids.locale ??= read(locale);
    if (!matches(ids, beforePublic) || !matches(ids, beforePublic?.scene) || !matches(ids, live) ||
        (meta.token != null && live.token != null && meta.token !== live.token) ||
        (meta.revision != null && live.revision != null && meta.revision !== live.revision)) return null;
    if (beforePublic) life.activity();
    cancel();
    const token = meta.token ?? live.token ?? Symbol('table');
    const t = turn = { ...ids, token, scope: createMountScope(), pending: true, action: action?.slice(),
      revision: meta.revision ?? beforePublic?.revision ?? live.revision, expectedRevision: meta.expectedRevision,
      pace: speed(), reduced: life.getState().reduced, width: root.clientWidth, height: root.clientHeight };
    if (!valid(t)) { cancel(); return null; }
    if (meta.signal && beforePublic) t.scope.listen(meta.signal, 'abort', cancel);
    try {
      t.before = structuredClone(before);
      if (ids.gameId === cup || action?.[0]?.startsWith?.('mg-cup-')) t.geometry = geometry(root);
    } catch { cancel(); return null; }
    return token;
  }

  // Keep the release guard alive after skipping, independently of WAAPI.
  function skippable(batch, duration, finish) {
    const stop = () => { batch.abort(); finish(); };
    const consume = e => { e.preventDefault(); e.stopImmediatePropagation(); };
    batch.listen(root, 'pointerdown', e => {
      consume(e);
      const guard = createMountScope();
      guard.listen(scope.signal, 'abort', guard.abort);
      for (const type of ['pointerup', 'pointercancel', 'click', 'pointerdown']) {
        guard.listen(events, type, next => {
          if (next.pointerId !== e.pointerId && !(type === 'click' && next.pointerId == null && next.detail)) return;
          if (type === 'pointerdown' || type === 'pointercancel') return guard.abort();
          consume(next);
          if (type === 'click') guard.abort();
          else guard.timeout(guard.abort, 350);
        }, { capture: true });
      }
      stop();
    }, { capture: true });
    batch.listen(root, 'keydown', e => {
      if (['Enter', ' ', 'Escape'].includes(e.key)) { consume(e); stop(); }
    }, { capture: true });
    batch.listen(root, 'click', e => { consume(e); stop(); }, { capture: true });
    batch.timeout(stop, duration);
  }

  function revisionKey({ campaignId, runId, tableId, sceneId }) {
    return JSON.stringify([campaignId, runId, tableId, sceneId]);
  }

  async function publish(p) {
    const { sceneId, revision, afterPublic, cinemaAllowed, facts, signal: pubSignal } = p;
    if (scope.signal.aborted) return false;
    if (pubSignal?.aborted || p.saved === false || p.routeCommitted === false) {
      if (turn?.pending && p.token === turn.token) cancel();
      return false;
    }
    if (sceneId == null || !Number.isSafeInteger(revision) || revision < 0) return false;
    const action = p.action && [...command(p.action)];
    if (afterPublic?.revision != null && afterPublic.revision !== revision) return false;
    if (!action) {
      if (turn?.pending || turn?.playing) return false;
      const gameId = p.gameId ?? gameOf(afterPublic);
      const cold = { ...p, gameId };
      if (!matches(cold, afterPublic) || !matches(cold, afterPublic?.receipt) ||
          !matches(cold, afterPublic?.scene) || revision < revisions.get(revisionKey(cold))) return false;
      if (gameId !== cup || cinemaAllowed !== true) {
        cancel();
        return false;
      }
      if (capture(null, cold) == null) return false;
    }
    const t = turn;
    if (!t?.pending || !matches(t, p) || !matches(t, p.beforePublic) ||
        (action && (p.token !== t.token || !feasible(t.before, action))) ||
        (t.action && (t.action.length !== action?.length || t.action.some((v, i) => v !== action[i])))) return false;
    const gameId = t.gameId ?? p.gameId ?? gameOf(afterPublic);
    const id = { ...t, gameId, sceneId, revision };
    const key = revisionKey(id);
    const receipt = resultOf(afterPublic, id);
    if (!matches(id, receipt) || !matches(id, afterPublic) ||
        (!receipt && !matches(id, afterPublic?.scene)) ||
        (p.beforePublic?.revision != null && p.beforePublic.revision !== t.revision) ||
        (t.expectedRevision != null && t.expectedRevision !== revision) ||
        (action && (revision <= t.revision || revision <= revisions.get(key)))) return false;
    Object.assign(t, { gameId, sceneId, revision, pending: false });
    if (!check(t)) return false;
    if (pubSignal) t.scope.listen(pubSignal, 'abort', cancel);
    revisions.set(key, revision);
    const tag = {};
    const bus = {
      play(name, options) { try { sound()?.play(name, { ...options, owner: tag }); } catch { /* Silent. */ } },
      stop() { try { (audio ?? ownedAudio)?.stop(tag); } catch { /* Silent. */ } },
    };
    t.scope.own(bus.stop);
    const batch = createMountScope();
    t.scope.own(batch.abort);
    const { before, pace, reduced } = t;
    let after, unmask;
    let cinema, detachPlayback, finished = false;
    function paint() {
      try { cinema.mountCinemaArt(root, after, t.scope.signal, !!receipt, () => valid(t)); }
      catch { /* Keep inline SVG. */ }
      revealBoard?.();
    }
    function finish() {
      if (finished || !check(t)) return;
      finished = true;
      t.playing = false;
      detachPlayback?.();
      if (cinema) paint();
      unmask?.();
      if (action && host.onFinish) {
        const align = () => { if (check(t)) host.onFinish({ sceneId, revision, facts }); };
        if (globalThis.requestAnimationFrame) t.scope.raf(align);
        else t.scope.timeout(align, 0);
      }
    }
    try {
      after = structuredClone(receipt ?? viewOf(afterPublic));
      if (kind === 'story' && action && before && after && deployment(before, after, facts)) {
        const duration = reduced ? 0 : pace === 'fast' ? 96 : 240;
        bus.play('dig.deploy', { signal: batch.signal, reduced });
        if (duration) {
          const fx = root.querySelector('[data-dig-deploy]')?.animate?.([{ opacity: .3 }, { opacity: 1 }], { duration });
          if (fx) batch.own(() => fx.cancel());
          t.playing = true;
          skippable(batch, duration, finish);
        } else finish();
      } else if (gameId === cup && cinemaAllowed === true && after) {
        // Never reveal a fresh round under the ritual. If a cold import
        // misses the first frame, keep the resting board and only enhance art.
        let clearDeadline;
        if (action && t.geometry && !reduced) {
          unmask = maskBoard(root, overlay, t.scope);
          if (!cachedCinema && globalThis.requestAnimationFrame) clearDeadline = t.scope.raf(finish);
        }
        cinema = cachedCinema ?? await loadCinema();
        if (!scope.signal.aborted) cachedCinema = cinema;
        clearDeadline?.();
        if (!check(t)) return false;
        sound(cinema.mountPantheonAudio);
        if (finished) paint();
        else if (!action || !t.geometry) finish();
        else {
          t.playing = true;
          // A held pointer can outlive the turn. Only host disposal should
          // tear down its release guard once playback has finished.
          const fxAbort = new AbortController();
          const abort = fxAbort.abort.bind(fxAbort, undefined);
          scope.signal.addEventListener('abort', abort, { once: true, signal: fxAbort.signal });
          detachPlayback = t.scope.listen(t.scope.signal, 'abort', abort, { once: true });
          cinema.playCinema({ geometry: t.geometry, before, action, after, locale: t.locale, overlay, pace, reduced,
            signal: fxAbort.signal, audio: bus, onFinish: finish });
        }
      } else if (action && before && after && (gameId === forge || (gameId === dig && before.cells))) {
        const stage = gameId === forge ? await import('./forge-stage.js') : await import('./dig-stage.js');
        if (!check(t)) return false;
        const options = { pace, reduced };
        const delta = gameId === dig ? stage.digDelta(before, action, after) : undefined;
        const plan = gameId === forge ? stage.planForgeTransition(before, action, after, options)
          : stage.planDigTransition(delta, options);
        host.onPlan?.({ plan, delta, before, after });
        if (!check(t)) return false;
        const args = { root, plan, audio: bus, signal: batch.signal };
        if (gameId === forge) batch.own(stage.playForgeTimeline(args));
        else stage.playDigTimeline(args).catch(() => { batch.abort(); finish(); });
        if (plan.durationMs) {
          t.playing = true;
          skippable(batch, plan.durationMs, finish);
        } else finish();
      } else finish();
    } catch {
      batch.abort();
      finish();
    }
    return true;
  }
  return { capture, publish, cancel, dispose, getState, setCovered };
}
