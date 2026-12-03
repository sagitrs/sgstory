import { DIAMOND_ROWS, deepFreeze } from '../engine/types.js';
import { attack, block, card, draw, encounter, enemy, energy, guard, hit, intent, status } from './builders.js';

const cards = [
  { ...card('dawn-reserve', 'Dawn Reserve', 'common', 'skill', 0, 'self',
    [energy(1)], { effects: [energy(2)] }, { retain: true, exhaust: true }),
    art: './assets/art/cards/dawn-reserve.webp' },
  { ...card('orbit-guard', 'Orbit Guard', 'common', 'skill', 0, 'self',
    [block(4), draw(1)], { effects: [block(6), draw(1)] }, { retain: true, exhaust: true }),
    art: './assets/art/cards/orbit-guard.webp' },
  { ...card('meteor-ray', 'Meteor Ray', 'common', 'attack', 2, 'single-enemy',
    [attack(17)], { effects: [attack(23)] }, { retain: true }),
    art: './assets/art/cards/meteor-ray.webp' },
  { ...card('comet-pulse', 'Comet Pulse', 'uncommon', 'attack', 1, 'all-enemies',
    [attack(5), status('weak', 1, 'all-enemies'), status('vulnerable', 1, 'all-enemies')],
    { effects: [attack(8), status('weak', 1, 'all-enemies'), status('vulnerable', 1, 'all-enemies')] }, { exhaust: true }),
    art: './assets/art/cards/comet-pulse.webp' },
  { ...card('fixed-star', 'Fixed Star', 'uncommon', 'power', 0, 'self',
    [status('metallicize', 2)], { effects: [status('metallicize', 3)] }),
    art: './assets/art/cards/fixed-star.webp' },
  { ...card('zenith-array', 'Zenith Array', 'uncommon', 'attack', 2, 'single-enemy',
    [attack(7, 3)], { effects: [attack(7, 4)] }, { exhaust: true }),
    art: './assets/art/cards/zenith-array.webp' },
  { ...card('first-spark', 'First Spark', 'rare', 'skill', 0, 'self',
    [energy(1), draw(1)], { effects: [energy(1), draw(2)] }, { innate: true, exhaust: true }),
    art: './assets/art/cards/first-spark.webp' },
  { ...card('sun-furnace', 'Sun Furnace', 'rare', 'power', 2, 'self',
    [status('strength', 2), status('dexterity', 2)], { cost: 1 }),
    art: './assets/art/cards/sun-furnace.webp' },
].map(def => ({ ...def, pool: 'world', floor: 23 }));

export const floor23Spire = deepFreeze({
  id: 'floor23-spire',
  floor: 23,
  name: 'Starlit Spire',
  subtitle: 'A fractured observatory suspended in starlight',
  theme: {
    palette: { background: '#19152f', surface: '#322852', accent: '#f4d683', text: '#f9efff' },
    icon: 'star-orbit',
    art: './assets/art/worlds/f23-spire.webp',
  },
  topology: {
    type: 'diamond-dag',
    rows: DIAMOND_ROWS.map((row, i) => i === 4 ? ['elite', 'combat'] : row),
  },
  pools: {
    cards,
    extraCards: [{
      ...card('star-oath', 'Star Oath', 'special', 'power', 1, 'self',
        [status('strength', 1), status('dexterity', 1), status('metallicize', 2)], { cost: 0 }, { innate: true }),
      pool: 'world', floor: 23, art: './assets/art/cards/star-oath.webp',
    }],
    blessings: [
      {
        id: 'first-light', name: 'First Light', scope: 'floor',
        description: 'Start each fight on this floor with 1 extra Energy and draw 1 extra card.',
        hooks: { onCombatStart: [energy(1), draw(1)] },
      },
      {
        id: 'patient-orbit', name: 'Patient Orbit', scope: 'floor',
        description: 'Gain Star Oath. Start each fight on this floor with 2 Metallicize.',
        effects: [{ type: 'card', cardId: 'star-oath' }],
        hooks: { onCombatStart: [status('metallicize', 2)] },
      },
      {
        id: 'zenith-vow', name: 'Zenith Vow', scope: 'run',
        description: 'Start each fight this run with 1 Strength and 1 Dexterity.',
        hooks: { onCombatStart: [status('strength', 1), status('dexterity', 1)] },
      },
    ],
    relics: [
      {
        id: 'morning-lens', name: 'Morning Lens',
        art: './assets/art/relics/morning-lens.webp',
        description: 'Start each fight with 2 extra Energy.',
        hooks: { onCombatStart: [energy(2)] },
      },
      {
        id: 'brass-ephemeris', name: 'Brass Ephemeris',
        art: './assets/art/relics/brass-ephemeris.webp',
        description: 'Start each fight with 1 Strength.',
        hooks: { onCombatStart: [status('strength', 1)] },
      },
      {
        id: 'falling-pin', name: 'Falling Pin',
        art: './assets/art/relics/falling-pin.webp',
        description: 'Start each fight with 2 Thorns.',
        hooks: { onCombatStart: [status('thorns', 2)] },
      },
    ],
    enemies: {
      normal: [
        encounter('orrery-watch', 'Orrery Watch',
          { ...enemy('orrery-hound', 'Orrery Hound', 59, hit('Gear Teeth', 5, 3),
            intent('mixed', 'Wind Up', block(8), status('strength', 2)), hit('Pendulum', 17)),
            art: './assets/art/enemies/orrery-hound.webp' }),
        encounter('twin-parallax', 'Twin Parallax',
          { ...enemy('near-parallax', 'Near Parallax', 30, hit('Starshot', 10), guard('Occult', 9)),
            art: './assets/art/enemies/near-parallax.webp' },
          { ...enemy('far-parallax', 'Far Parallax', 27,
            intent('mixed', 'Set the Sights', status('strength', 2), status('vulnerable', 2, 'target')),
            hit('Twofold Ray', 6, 2)),
            art: './assets/art/enemies/far-parallax.webp' }),
        encounter('zenith-stair', 'Zenith Stair',
          { ...enemy('zenith-sphinx', 'Zenith Sphinx', 62, hit('Arc Beam', 18),
            intent('mixed', 'Refract', block(10), attack(7)), hit('Falling Stars', 5, 3)),
            randomStart: true, art: './assets/art/enemies/zenith-sphinx.webp' }),
      ],
      elite: [
        encounter('void-sentinel-fight', 'Void Sentinel',
          { ...enemy('void-sentinel', 'Void Sentinel', 87,
            intent('mixed', 'Gravitic Shell', block(12), status('strength', 2)),
            hit('Null Pulse', 8, 3), hit('Event Horizon', 22)),
            art: './assets/art/enemies/void-sentinel.webp' }),
      ],
      boss: [
        encounter('celestial-arbiter-fight', 'The Celestial Arbiter',
          { ...enemy('celestial-arbiter', 'The Celestial Arbiter', 152,
            intent('mixed', 'Seal of Office', block(17), status('ritual', 2)),
            hit('Astral Verdict', 9, 3),
            hit('Falling Gavel', 20),
            guard('Seal the Court', 17)),
            art: './assets/art/enemies/celestial-arbiter.webp' }),
      ],
    },
    events: [
      {
        id: 'astral-orrery', name: 'Astral Orrery',
        description: 'The stalled model of the night sky has one empty counterweight and one still-glowing lens.',
        choices: [
          { id: 'align-the-spheres', name: 'Align the Spheres', description: 'Pay 40 Gold; gain Dawn Reserve.',
            effects: [{ type: 'gold', amount: -40 }, { type: 'card', cardId: 'dawn-reserve' }] },
          { id: 'claim-the-lens', name: 'Claim the Lens', description: 'Lose 12 HP for a Spire relic.',
            effects: [{ type: 'lose-hp', amount: 12 }, { type: 'relic' }] },
          { id: 'bathe-in-light', name: 'Bathe in Light', description: 'Heal 9 HP.',
            effects: [{ type: 'heal', amount: 9 }] },
        ],
      },
      {
        id: 'memory-ledger', name: 'Memory Ledger',
        description: 'A ledger writes down every technique you remember. Its last page gives you the quill.',
        choices: [
          { id: 'erase-a-line', name: 'Erase a Line', description: 'Lose 8 HP; remove a random card.',
            effects: [{ type: 'lose-hp', amount: 8 }, { type: 'remove' }] },
          { id: 'read-it-aloud', name: 'Read It Aloud', description: 'Gain 16 Gold.',
            effects: [{ type: 'gold', amount: 16 }] },
          { id: 'sign-the-ledger', name: 'Sign the Ledger', description: 'Gain 90 Gold and Greed Debt, an unplayable Curse that costs 1 HP at the end of turn in hand.',
            effects: [{ type: 'gold', amount: 90 }, { type: 'card', cardId: 'greed-debt' }] },
        ],
      },
    ],
  },
});

export default floor23Spire;
