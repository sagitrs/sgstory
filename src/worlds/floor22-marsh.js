import { DIAMOND_ROWS, deepFreeze } from '../engine/types.js';
import { attack, block, card, draw, encounter, enemy, guard, hit, intent, status } from './builders.js';

const poison = (amount, target = 'target') => status('poison', amount, target);
const weak = amount => status('weak', amount, 'target');
const frail = amount => status('frail', amount, 'target');

const cards = [
  { ...card('glass-darts', 'Glass Darts', 'common', 'attack', 0, 'single-enemy',
    [attack(2, 2)], { effects: [attack(3, 2)] }),
    art: './assets/art/cards/glass-darts.webp' },
  { ...card('opal-shell', 'Opal Shell', 'common', 'skill', 1, 'all-enemies',
    [block(5), status('weak', 1, 'all-enemies')], { effects: [block(8), status('weak', 1, 'all-enemies')] }),
    art: './assets/art/cards/opal-shell.webp' },
  { ...card('dew-draught', 'Dew Draught', 'common', 'skill', 0, 'self',
    [{ type: 'heal', amount: 2 }, draw(1)], { effects: [{ type: 'heal', amount: 4 }, draw(1)] }, { exhaust: true }),
    art: './assets/art/cards/dew-draught.webp' },
  { ...card('mirror-veil', 'Mirror Veil', 'uncommon', 'skill', 1, 'single-enemy',
    [block(9), weak(1)], { effects: [block(13), weak(1)] }, { retain: true, exhaust: true }),
    art: './assets/art/cards/mirror-veil.webp' },
  { ...card('clear-reflux', 'Clear Reflux', 'uncommon', 'skill', 1, 'single-enemy',
    [block(5), poison(2), draw(1)], { effects: [block(7), poison(3), draw(1)] }),
    art: './assets/art/cards/clear-reflux.webp' },
  { ...card('prism-lattice', 'Prism Lattice', 'uncommon', 'power', 1, 'self',
    [status('dexterity', 2)], { effects: [status('dexterity', 3)] }),
    art: './assets/art/cards/prism-lattice.webp' },
  { ...card('venom-flask', 'Venom Flask', 'rare', 'skill', 1, 'single-enemy',
    [poison(6), weak(2)], { effects: [poison(8), weak(2)] }, { exhaust: true }),
    art: './assets/art/cards/venom-flask.webp' },
  { ...card('quick-strain', 'Quick Strain', 'rare', 'skill', 0, 'self',
    [draw(2)], { effects: [draw(3)] }, { innate: true, exhaust: true }),
    art: './assets/art/cards/quick-strain.webp' },
].map(def => ({ ...def, pool: 'world', floor: 22 }));

const shard = { ...enemy('shard-minion', 'Shard Minion', 8, hit('Glass Fang', 5)), art: './assets/art/enemies/shard-minion.webp' };

export const floor22Marsh = deepFreeze({
  id: 'floor22-marsh',
  floor: 22,
  name: 'Glass Marsh',
  subtitle: 'Iridescent pools and reed beds of living glass',
  theme: {
    palette: { background: '#102a2a', surface: '#254849', accent: '#8befce', text: '#e7fff9' },
    icon: 'glass-reeds',
    art: './assets/art/worlds/f22-marsh.webp',
  },
  topology: { type: 'diamond-dag', rows: DIAMOND_ROWS },
  pools: {
    cards,
    extraCards: [{
      ...card('mirror-prism', 'Mirror Prism', 'special', 'skill', 0, 'self',
        [block(8), draw(2)], { effects: [block(12), draw(2)] }, { retain: true, exhaust: true }),
      pool: 'world', floor: 22, art: './assets/art/cards/mirror-prism.webp',
    }],
    blessings: [
      {
        id: 'dew-crown', name: 'Dew Crown', scope: 'floor',
        description: 'Start each fight on this floor by applying 3 Poison to all enemies.',
        hooks: { onCombatStart: [poison(3, 'all-enemies')] },
      },
      {
        id: 'moss-mantle', name: 'Moss Mantle', scope: 'run',
        description: 'Add Mirror Prism to your deck for the rest of the run.',
        effects: [{ type: 'card', cardId: 'mirror-prism' }],
      },
      {
        id: 'clearwater-oath', name: 'Clearwater Oath', scope: 'run',
        description: 'Heal 9 HP now. Start every fight this run with 5 Block.',
        effects: [{ type: 'heal', amount: 9 }],
        hooks: { onCombatStart: [block(5)] },
      },
    ],
    relics: [
      {
        id: 'mirror-bead', name: 'Mirror Bead',
        art: './assets/art/relics/mirror-bead.webp',
        description: 'Draw 1 extra card at the start of each fight.',
        hooks: { onCombatStart: [draw(1)] },
      },
      {
        id: 'reed-strainer', name: 'Reed Strainer',
        art: './assets/art/relics/reed-strainer.webp',
        description: 'Apply 2 Poison to all enemies at the start of each fight.',
        hooks: { onCombatStart: [poison(2, 'all-enemies')] },
      },
      {
        id: 'opal-spindle', name: 'Opal Spindle',
        art: './assets/art/relics/opal-spindle.webp',
        description: 'Gain 3 Block at the end of your turn.',
        hooks: { onTurnEnd: [block(3)] },
      },
    ],
    enemies: {
      normal: [
        encounter('mire-leech-nest', 'Mire Leech Nest',
          { ...enemy('mire-leech', 'Mire Leech', 46,
            intent('mixed', 'Latch', attack(9), poison(2)), hit('Rasp', 14), guard('Sink', 8)),
            art: './assets/art/enemies/mire-leech.webp' }),
        encounter('glasswing-pair', 'Glasswing Pair',
          { ...enemy('amber-glasswing', 'Amber Glasswing', 23, hit('Wing Cut', 5, 2), guard('Fold Wings', 6)),
            art: './assets/art/enemies/amber-glasswing.webp' },
          { ...enemy('jade-glasswing', 'Jade Glasswing', 23,
            intent('debuff', 'Dust Veil', weak(2)), hit('Skim', 9)),
            art: './assets/art/enemies/jade-glasswing.webp' }),
        encounter('prism-toad-patrol', 'Prism Toad Patrol',
          { ...enemy('prism-toad', 'Prism Toad', 49,
            intent('mixed', 'Croak', block(9), frail(2)), hit('Lunge', 16), hit('Tongue Lash', 10)),
            randomStart: true, art: './assets/art/enemies/prism-toad.webp' }),
      ],
      elite: [
        encounter('alchemist-construct-fight', 'Alchemist Construct',
          { ...enemy('alchemist-construct', 'Alchemist Construct', 74,
            intent('mixed', 'Corrosive Spray', attack(12), poison(3)),
            intent('mixed', 'Seal the Vat', block(11), frail(2)), hit('Twin Pistils', 10, 2)),
            art: './assets/art/enemies/alchemist-construct.webp' }),
      ],
      boss: [
        {
          ...encounter('sovereign-of-shards-fight', 'Sovereign of Shards',
            { ...enemy('sovereign-of-shards', 'Sovereign of Shards', 107,
              intent('summon', 'Raise a Reflection', { type: 'summon', enemyId: shard.id },
                { type: 'add-card', cardId: 'dazed', pile: 'discardPile' }),
              intent('mixed', 'Splinter Rain', attack(13), weak(2), frail(2)),
              intent('mixed', 'Silver Venom', attack(10), poison(4)),
              hit('Crownfall', 18)),
              art: './assets/art/enemies/sovereign-of-shards.webp' }),
          summons: [shard],
        },
      ],
    },
    events: [
      {
        id: 'mirror-pool', name: 'The Mirror Pool',
        description: 'Your reflection offers an intact sliver of its armor. The water between you is sharp.',
        choices: [
          { id: 'reach-through', name: 'Reach Through', description: 'Lose 9 HP; gain Mirror Veil.',
            effects: [{ type: 'lose-hp', amount: 9 }, { type: 'card', cardId: 'mirror-veil' }] },
          { id: 'sip-the-dew', name: 'Sip the Dew', description: 'Heal 7 HP.',
            effects: [{ type: 'heal', amount: 7 }] },
          { id: 'skim-the-silt', name: 'Skim the Silt', description: 'Gain 20 Gold.',
            effects: [{ type: 'gold', amount: 20 }] },
        ],
      },
      {
        id: 'tinkerers-toll', name: "Tinkerer's Toll",
        description: 'A tinker on stilts trades in useful things dredged from the bog.',
        choices: [
          { id: 'buy-the-kit', name: 'Buy the Kit', description: 'Pay 55 Gold for a Marsh relic.',
            effects: [{ type: 'gold', amount: -55 }, { type: 'relic' }] },
          { id: 'trade-a-tool', name: 'Trade a Tool', description: 'Lose a random deck card; gain 25 Gold.',
            effects: [{ type: 'remove' }, { type: 'gold', amount: 25 }] },
          { id: 'help-dredge', name: 'Help Dredge', description: 'Lose 5 HP; upgrade a random eligible card.',
            effects: [{ type: 'lose-hp', amount: 5 }, { type: 'upgrade' }] },
        ],
      },
    ],
  },
});

export default floor22Marsh;
