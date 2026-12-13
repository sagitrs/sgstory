import { createHamletBase, quoteUpgradeTrack } from '../../src/engine/hamlet-base.js';
import { HAMLET_BUILDINGS } from '../../src/worlds/hamlet-rules.js';

// Q1 freezes the six Camp priority inputs; outputs are asserted in e4-camp-copy.test.js.
export const CAMP_STATES = ['recovery', 'pending', 'paused', 'active', 'idle', 'empty'];
export const PENDING_KINDS = ['legacy', 'refit', 'letter', 'deploy', 'contract'];
export const SCENE_KEYS = ['fight', 'shop', 'event', 'rest', 'map'];
// A real post-run receipt: principal, net earned and kept instance IDs.
const lastReturn = { reason: 'duel-win', principalReturned: 15, earnedReturned: 32,
  keptIds: ['leg:1'], hpAfterAid: 24 };
const names = { en: { job: 'Warrior', kept: 'Shield' }, 'zh-CN': { job: '战士', kept: '盾牌' } };
const quotesFrom = base => HAMLET_BUILDINGS.flatMap(({ tracks }) =>
  tracks.map(({ id }) => quoteUpgradeTrack(base, id)));

export function campCases(locale) {
  const { job, kept } = names[locale];
  const base = { identity: 'away', jobLabel: job, location: { floor: 21, row: 3 },
    phase: { scene: 'fight' }, locale };
  const receipt = { lastReturn: { ...lastReturn, keptIds: [...lastReturn.keptIds] },
    keptNames: { 'leg:1': kept } };
  const memory = { kind: 'memory', label: locale === 'en' ? 'Review keepsakes' : '回顾纪念', detail: 'Act I' };
  const goal = { kind: 'goal', label: locale === 'en' ? 'Choose a route' : '选择路线', detail: 'F22' };
  const maxed = { ...createHamletBase(),
    tracks: Object.fromEntries(Object.keys(createHamletBase().tracks).map(id => [id, 3])) };
  return {
    locale, base,
    recovery: [{ ...base, unavailable: true }, { ...base, identity: 'conflict' },
      { ...base, identity: 'corrupt' }],
    pending: [...PENDING_KINDS.map(kind => ({ ...base, paused: true, phase: { scene: 'fight', pending: { kind } } })),
      { ...base, phase: { scene: 'reward' } }],
    paused: { ...base, paused: true },
    active: { ...base, paused: false },
    idle: {
      upgrade: { identity: 'ready', locale, receipt, treasury: 99, tracks: quotesFrom({ ...createHamletBase(), treasury: 99 }), next: memory },
      shortfall: { identity: 'ready', locale, treasury: 36, tracks: quotesFrom({ ...createHamletBase(), treasury: 36 }), next: goal },
      maxed: { identity: 'ready', locale, treasury: 99, tracks: quotesFrom(maxed), next: goal },
      fallback: { identity: 'ready', locale },
    },
    empty: { identity: 'no-traveler', locale },
    noFake: [{ ...base, location: { floor: 'tower:21', row: 0 }, phase: { scene: 'shop' } },
      { ...base, location: null, phase: { scene: undefined } },
      { ...base, location: { floor: 22, row: -1 }, phase: { scene: 'event' } }],
    goal,
  };
}
