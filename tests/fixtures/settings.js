import { createRun, dispatch, dispatchWithOutcome } from '../../src/engine/run.js';
import { commitFeedback, emptyFeedback } from '../../src/ui/feedback.js';
import { chooseBlessing, fixtures, play, quickPack, quickRouteToBoss, select, skip, winQuickFight } from '../helpers.js';

export const embark = (base, heroId) => dispatch(base, { type: 'EMBARK', heroId, nodeId: 'portal-f21' });

export function settingsFixtures(seed, heroId) {
  const registry = fixtures(quickPack(21, pack => {
    pack.topology.slots.event = ['borrowed-mold'];
  }));
  const base = createRun({ seed, heroId, registry });
  const blessing = embark(base, heroId);
  const map = chooseBlessing(blessing, 'warm-anvil');
  const combat = select(map, 'f21-r1-n0');
  const reward = winQuickFight(combat);
  const event = select(skip(reward), 'f21-r2-n1');
  const mid = play(event, 'take-the-shackle', 'event');
  const shop = select(mid, 'f21-r3-n1');
  const treasure = select(mid, 'f21-r3-n2');
  const rest = select(skip(winQuickFight(select(play(shop, 'leave-shop', 'merchant'), 'f21-r4-n1'))), 'f21-r5-n0');
  const bossReward = winQuickFight(quickRouteToBoss(blessing, 'warm-anvil'));
  const victory = skip(bossReward);
  const defeat = dispatch({ ...event, player: { ...event.player, hp: 4 } }, { type: 'CHOOSE_EVENT', choiceId: 'hold-clamp' });
  return { base, blessing, map, combat, reward, event, rest, treasure, shop, bossReward, victory, defeat };
}

export function eventFeedback(event) {
  const { state, outcome } = dispatchWithOutcome(event, { type: 'CHOOSE_EVENT', choiceId: 'hold-clamp' });
  return { state, feedback: commitFeedback(emptyFeedback(), outcome) };
}
