import { choice as oldChoice, line } from './climb-event-copy.js';
import { SCENE_EVENT_POOLS } from './expedition-event-pools.js';

export { card, fixture, gold, hp, line, outcome, relic } from './climb-event-copy.js';

const profiles = {
  solo: ['cipher-desk', 0], lead: ['echo-school', 0], support: ['echo-school', 1], rival: ['pressure-gate', 0],
};
export function person(id, group, name, lore, profile, options = {}) {
  const [room, index] = profiles[profile] ?? [];
  const combat = room && SCENE_EVENT_POOLS.kiln.events.find(event => event.id === room).targets[index].combatProfile;
  const { aidSide, art, hostilityLore } = options;
  return { id, group, name, lore, ...(art && { art: `./assets/art/enemies/${art}.webp` }),
    ...(hostilityLore && { hostilityLore }),
    ...(combat && { combatProfile: { id, name: name.en, maxHp: combat.maxHp, intents: combat.intents },
      victoryOutcomeKey: options.victory ?? 'victory' }),
    ...(aidSide && { aidSide, assistName: aidSide === 'order' ?
      line(`${name.en} · Brace`, `${name['zh-CN']}·稳姿援护`) :
      line(`${name.en} · Counterstrike`, `${name['zh-CN']}·反击`) }) };
}

// Native choices describe ordered transactions. Selection itself lives only
// in the command and receipt, never in the registry.
export function bargain(id, target, label, text, effects, cost = []) {
  const { refusal } = oldChoice(id, target, label, effects);
  return { choice: { id, target, label, refusal, cost, effects, outcomeKey: id }, text };
}

export function event(id, title, intro, cast, fixtures, bargains, outcomes, hostileEdges = []) {
  return { id, title, intro, cast, fixtures, hostileEdges, choices: bargains.map(entry => entry.choice),
    outcomes: { ...outcomes, ...Object.fromEntries(bargains.map(({ choice, text }) => [choice.id, { text }])) } };
}

export function retain(source, intro) {
  const { paragraphs, choices, ...room } = source;
  return { ...room, intro, choices: choices.map(({ requires, selection, ...option }) => option) };
}
