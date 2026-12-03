import { greedyCombat, macroAction } from './policy.mjs';

const profile = { novice: true, guard: 1.12, draw: 0.9 };

export const NoviceBot = {
  id: 'novice',
  name: 'Novice',
  description: 'Greedy single-card play, rarity-first drafts, conservative routes and rests.',
  heroIds: ['warrior', 'rogue'],
  chooseAction(state, ctx) {
    return state.phase === 'combat' ? greedyCombat(state.combat, profile) : macroAction(state, ctx, profile);
  },
};
