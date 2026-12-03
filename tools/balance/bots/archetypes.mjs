import { greedyCombat, macroAction } from './policy.mjs';

const archetype = (heroId, theme, name, description, profile) => ({
  id: `${heroId}-${theme}`, name, description, heroIds: [heroId],
  chooseAction(state, ctx) {
    return state.phase === 'combat' ? greedyCombat(state.combat, profile) : macroAction(state, ctx, profile);
  },
});

export const ArchetypeBots = [
  archetype('warrior', 'strength', 'Warrior Strength', 'Scales Strength and Vulnerable into multi-hit burst.',
    { strength: 6, ritual: 8, vulnerable: 2.8, multi: 1.45, guard: 0.86, elite: 4.2 }),
  archetype('warrior', 'guard', 'Warrior Guard', 'Stacks Block, Dexterity, Metallicize and Thorns for attrition.',
    { guard: 1.5, dexterity: 5, metallicize: 5, thorns: 5.5, strength: 2 }),
  archetype('rogue', 'poison', 'Rogue Poison', 'Wins with Poison while buying time with Weak and Block.',
    { poison: 1.75, weak: 1.8, guard: 1.28, dexterity: 4, elite: 3.7 }),
  archetype('rogue', 'tempo', 'Rogue Tempo', 'Leans into cheap attacks, Innate burst, draw and energy.',
    { free: 1.9, multi: 0.9, draw: 2, innate: 3.4, poison: 0.72, guard: 0.92 }),
];
