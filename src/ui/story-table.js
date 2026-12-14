import { G2c } from '../engine/cup-version.js';
import { isDigCellAction } from '../engine/dwarven-vein-dig.js';
import { digDelta } from './dig-stage.js';
import { mountTablePresentation } from './table-motion.js';
import { loadStory } from './story-lazy.js';

function tableAction({ verbId, entityId, selection }) {
  if (isDigCellAction(verbId)) {
    const action = [verbId, Number(entityId), selection.cell];
    if (verbId === 'mg-place') action.push(selection.rot);
    return action;
  }
  if (verbId === 'mg-discard') return [verbId, Number(entityId)];
  return entityId == null ? [verbId] : [verbId, entityId];
}

// Only public table state crosses the storage boundary. A terminal action can
// leave the table and run automatic Story steps in the very same revision.
export function mountStoryTable({ root, signal, audio, life, locale, pace, current, fallback,
  loadCinema = () => loadStory('table') }) {
  let available = true, epoch = 0;
  const host = { kind: 'story', current };
  const motion = mountTablePresentation({ root, host, signal, audio, life, locale, pace,
    async loadCinema() {
      const ticket = epoch;
      try { return await loadCinema(); }
      catch (error) {
        if (ticket !== epoch || signal?.aborted) throw error;
        available = false;
        fallback?.();
        throw error;
      }
    } });
  const options = gameId => ({ kind: 'story',
    cinema: gameId === G2c && available ? { soundOn: audio.enabled } : null });
  function capture(frame, command) {
    if (!frame || !command?.verbId?.startsWith('mg-') || command.verbId === 'mg-start') return;
    const { view, ...identity } = frame;
    const action = tableAction(command);
    const token = motion.capture(view, { ...identity, action, expectedRevision: frame.revision + 1 });
    if (token != null) return { ...identity, action, token, beforePublic: { view, revision: frame.revision } };
  }
  function restore(frame) {
    if (frame?.gameId !== G2c || !available) return false;
    return motion.publish({ ...frame, afterPublic: { view: frame.view, revision: frame.revision }, cinemaAllowed: true });
  }
  function cancel() {
    epoch++;
    host.onFinish = null;
    motion.cancel();
  }
  function publish(pending, result, frame, signal, align) {
    if (result.status !== 'saved' || signal?.aborted) {
      cancel();
      return false;
    }
    const { campaignId, revision } = result.state;
    if (!pending) return restore(frame);
    const { gameId, sourceNodeId, sceneId } = pending;
    const same = frame?.sceneId === sceneId && frame.gameId === gameId;
    const receipts = (result.receipts ?? []).filter(r => r.source === 'tower' && r.kind === 'minigame' &&
      r.data?.gameId === gameId && r.data.sourceNodeId === sourceNodeId);
    if (campaignId !== pending.campaignId || revision !== pending.revision + 1 || (!same && receipts.length !== 1)) {
      cancel();
      return false;
    }
    host.onFinish = align;
    return motion.publish({ ...pending, revision, saved: true, signal, cinemaAllowed: gameId === G2c && available,
      afterPublic: same ? { revision, view: frame.view } : { revision, receipts }, facts: receipts });
  }
  return { options, capture, restore, publish, cancel, dispose() { cancel(); motion.dispose(); } };
}

export function storyTableTransition(pending, scene) {
  if (!pending || scene?.kind !== 'minigame' || scene.gameId !== pending.gameId) return;
  const { action, beforePublic: { view: before } } = pending;
  const delta = scene.gameId === 'dwarven-vein-dig/2' ? digDelta(before, action, scene.view) : undefined;
  return { before, action, delta };
}
