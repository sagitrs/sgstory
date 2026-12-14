import { G2c } from '../engine/cup-version.js';
import { minigamePrinting } from '../worlds/minigame-printings.js';
import { mountGameAudio } from './audio-bus.js';
import { poolSummary } from './sandbox-pool-view.js';
import { mountTablePresentation } from './table-motion.js';

export function mountSandboxTable({ root, storage, life, pace, signal, locale, route, fallback,
  loadCinema = () => import('./table-cinema.js'), mount = mountTablePresentation }) {
  let current, finish, unavailable = false;
  const audio = mountGameAudio({ storage, events: root.ownerDocument.defaultView, signal, onChange() {
    const toggle = root.querySelector('[data-control="pantheon-sound"]');
    if (!toggle) return;
    toggle.setAttribute('aria-pressed', String(audio.enabled));
    toggle.querySelector('svg path:last-child').setAttribute('d',
      audio.enabled ? 'M16 9q3 3 0 6M19 6q6 6 0 12' : 'M4 3l16 18');
  } });
  const host = {
    kind: 'sandbox',
    current: () => ({ ...current, route: route(), locale: locale() }),
    onFinish({ sceneId, revision }) {
      if (current?.sceneId !== sceneId || current.revision !== revision) return;
      const align = finish;
      finish = undefined;
      align?.();
    },
  };
  const motion = mount({ root, overlay: root, host, locale, pace, audio, life, signal,
    async loadCinema() {
      const owner = current;
      try { return await loadCinema(); }
      catch (error) {
        if (owner === current && !signal.aborted) {
          unavailable = true;
          fallback();
        }
        throw error;
      }
    },
  });

  function cancel() {
    current = finish = undefined;
    motion.cancel();
    audio.stop();
  }
  function context(state) {
    const gameId = state.scene.gameId ?? state.minigameReceipt?.gameId;
    const printing = gameId && state.pool?.event.map(minigamePrinting).find(item => item?.gameId === gameId);
    const lang = locale();
    const poolLine = state.pool && (lang === 'zh' ? '当前池 · ' : 'Current pool · ') + poolSummary(state.pool, lang).line;
    return { kind: 'sandbox', printing, poolLine, cinema: gameId === G2c && !unavailable && { soundOn: audio.enabled } };
  }
  function identity({ runId, revision, scene, minigameReceipt }) {
    const { gameId, r, col } = minigameReceipt ?? scene;
    const sceneId = JSON.stringify([runId, gameId, r, col]);
    return { sceneId, runId, revision, gameId, route: route(), locale: locale() };
  }
  function capture(state, action) {
    if (state.scene.kind !== 'minigame' || !action[0].startsWith('mg-')) return;
    const id = identity(state);
    current = id;
    const beforePublic = { ...id, view: state.scene.view };
    const token = motion.capture(beforePublic, { ...id, action, expectedRevision: id.revision + 1 });
    if (token != null) return { id, token, action, beforePublic };
  }
  function publish(state, turn, status, facts, align) {
    const id = identity(state);
    if (signal.aborted || turn.id !== current) return;
    if (status !== 'saved' || turn.id.sceneId !== id.sceneId || turn.id.revision + 1 !== id.revision ||
        turn.id.route !== id.route || turn.id.locale !== id.locale) return cancel();
    current = id;
    finish = align;
    const afterPublic = { ...id, view: state.scene.view, receipt: state.minigameReceipt };
    void motion.publish({ ...id, token: turn.token, action: turn.action, beforePublic: turn.beforePublic,
      afterPublic, facts, signal, saved: true, cinemaAllowed: !!context(state).cinema }).then(ok => {
      if (!ok && current === id) cancel();
    });
  }
  // Restoring a committed board may load art but must never replay a command.
  function cold(state) {
    if (signal.aborted || !context(state).cinema) return;
    current = identity(state);
    void motion.publish({ ...current, signal, cinemaAllowed: true,
      afterPublic: { view: state.scene.view, receipt: state.minigameReceipt } });
  }
  return {
    context, capture, publish, cold, cancel,
    toggleSound() { audio.setEnabled(!audio.enabled); },
    busy() { const { pending, playing } = motion.getState(); return pending || playing; },
    dispose() { cancel(); motion.dispose(); audio.dispose(); },
  };
}
