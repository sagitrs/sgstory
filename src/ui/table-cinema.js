import { capturePantheon, planPantheon, playPantheon } from './pantheon-fx.js';
import { mountPantheonArt, paintPantheonArt } from './pantheon-art.js';
import { mountPantheonAudio } from './pantheon-audio.js';

// This entry is evaluated only on an authorized, committed G2c route.
export { mountPantheonAudio };

export function mountCinemaArt(root, view, signal, receipt = false, current = () => true) {
  const scene = root.matches?.('[data-cinema]') ? root : root.querySelector('[data-cinema]');
  if (!scene || signal.aborted) return;
  const data = { keeperTipsy: view.keeperTipsy };
  // Claim views can still carry the entire deal. Never pass it to the loader.
  if (!receipt && ['tray', 'play', 'pick'].includes(view.phase)) {
    // Match the inset card back so fractional grid widths keep the corners tappable.
    for (const button of scene.querySelectorAll('.tarot button')) button.style.borderRadius = '6px';
    // Reserve three lines for the miniature's caption as cards are selected.
    const caption = scene.querySelector('.feedback p');
    if (caption && view.hand.length) Object.assign(caption.style, { lineHeight: '1.2', minHeight: '3lh' });
    data.tray = [...view.tray];
    // The renderer prefers cups over tray order whenever cups are present.
    data.cups = view.phase === 'tray' ? [] : view.cups.map(({ slot, id }) => ({ slot, id }));
    data.hand = view.hand.map(({ slot, id }) => ({ slot, id }));
  }
  // M0 checks aborted before every queued request and every individual paint.
  // Also reject a changed live host identity before its cancellation event runs.
  mountPantheonArt(scene, data, {
    get aborted() { return signal.aborted || !current(); },
    addEventListener: signal.addEventListener.bind(signal),
  });
}

export function playCinema({ geometry, before, action, after, locale, pace, reduced, ...options }) {
  const shot = capturePantheon(geometry, before, action, locale);
  const plan = planPantheon(shot, after, pace, reduced);
  if (!plan.duration && !plan.audio.length) return options.onFinish('done');
  const flow = playPantheon({ ...options, shot, after, pace, reduced, paintArt: paintPantheonArt });
  // Anchor the clock and its tracks together when playback is scheduled.
  // Otherwise pending WAAPI starts can slip to a later compositor frame.
  if (flow.active) {
    const layer = options.overlay.querySelector?.('[data-pantheon-fx]');
    const start = performance.now();
    for (const track of layer?.getAnimations?.({ subtree: true }) ?? []) {
      if (track.pending && track.timeline === layer.ownerDocument.timeline) track.startTime = start;
    }
  }
  return flow;
}
