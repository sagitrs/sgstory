import { DIAMOND_ROWS, deepFreeze } from '../engine/types.js';
import { attack, block, card, draw, encounter, enemy, guard, hit, intent, status } from './builders.js';

const poison = (amount, target = 'target') => status('poison', amount, target);
const weak = amount => status('weak', amount, 'target');
const frail = amount => status('frail', amount, 'target');

const cards = [
  card('reed-prick', 'Reed Prick', 'common', 'attack', 1, 'single-enemy',
    [attack(5), poison(3)], { effects: [attack(7), poison(4)] }),
  card('mire-mist', 'Mire Mist', 'common', 'skill', 1, 'single-enemy',
    [poison(5)], { effects: [poison(7)] }),
  card('opal-shell', 'Opal Shell', 'common', 'skill', 1, 'self',
    [block(6), draw(1)], { effects: [block(9), draw(1)] }),
  card('silt-snag', 'Silt Snag', 'common', 'attack', 1, 'single-enemy',
    [attack(6), weak(1)], { effects: [attack(8), weak(2)] }),
  card('quick-strain', 'Quick Strain', 'common', 'skill', 0, 'self',
    [draw(2)], { effects: [draw(3)] }, { exhaust: true }),
  card('vial-burst', 'Vial Burst', 'uncommon', 'skill', 1, 'all-enemies',
    [poison(4, 'all-enemies')], { effects: [poison(6, 'all-enemies')] }, { exhaust: true }),
  card('mirror-veil', 'Mirror Veil', 'uncommon', 'skill', 1, 'self',
    [block(10)], { effects: [block(14)] }, { retain: true, exhaust: true }),
  card('brittle-edge', 'Brittle Edge', 'uncommon', 'attack', 1, 'single-enemy',
    [attack(13), status('frail', 2)], { effects: [attack(17), status('frail', 2)] }),
  card('bog-flare', 'Bog Flare', 'uncommon', 'attack', 0, 'all-enemies',
    [attack(5)], { effects: [attack(8)] }, { ethereal: true, exhaust: true }),
  card('emerald-bloom', 'Emerald Bloom', 'rare', 'skill', 2, 'all-enemies',
    [poison(8, 'all-enemies'), status('weak', 2, 'all-enemies')],
    { effects: [poison(10, 'all-enemies'), status('weak', 2, 'all-enemies')] }, { exhaust: true }),
  card('prism-lattice', 'Prism Lattice', 'rare', 'power', 1, 'self',
    [status('dexterity', 2)], { effects: [status('dexterity', 3)] }),
  card('clear-reflux', 'Clear Reflux', 'rare', 'skill', 1, 'self',
    [block(11), draw(2)], { effects: [block(14), draw(3)] }, { retain: true }),
];

const shard = enemy('shard-minion', 'Shard Minion', 8, hit('Glass Fang', 5));

export const floor22Marsh = deepFreeze({
  id: 'floor22-marsh',
  floor: 22,
  name: 'Glass Marsh',
  subtitle: 'Iridescent pools and reed beds of living glass',
  theme: {
    palette: { background: '#102a2a', surface: '#254849', accent: '#8befce', text: '#e7fff9' },
    icon: 'glass-reeds',
  },
  topology: { type: 'diamond-dag', rows: DIAMOND_ROWS },
  pools: {
    cards,
    blessings: [
      {
        id: 'dew-crown', name: 'Dew Crown', scope: 'floor',
        description: 'Start each fight on this floor by applying 3 Poison to all enemies.',
        hooks: { onCombatStart: [poison(3, 'all-enemies')] },
      },
      {
        id: 'moss-mantle', name: 'Moss Mantle', scope: 'floor',
        description: 'Start each fight on this floor with 2 Dexterity.',
        hooks: { onCombatStart: [status('dexterity', 2)] },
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
        description: 'Draw 1 extra card at the start of each fight.',
        hooks: { onCombatStart: [draw(1)] },
      },
      {
        id: 'reed-strainer', name: 'Reed Strainer',
        description: 'Apply 2 Poison to all enemies at the start of each fight.',
        hooks: { onCombatStart: [poison(2, 'all-enemies')] },
      },
      {
        id: 'opal-spindle', name: 'Opal Spindle',
        description: 'Gain 3 Block at the end of your turn.',
        hooks: { onTurnEnd: [block(3)] },
      },
    ],
    enemies: {
      normal: [
        encounter('mire-leech-nest', 'Mire Leech Nest',
          enemy('mire-leech', 'Mire Leech', 46,
            intent('mixed', 'Latch', attack(9), poison(2)), hit('Rasp', 14), guard('Sink', 8))),
        encounter('glasswing-pair', 'Glasswing Pair',
          enemy('amber-glasswing', 'Amber Glasswing', 23, hit('Wing Cut', 5, 2), guard('Fold Wings', 6)),
          enemy('jade-glasswing', 'Jade Glasswing', 23,
            intent('debuff', 'Dust Veil', weak(2)), hit('Skim', 9))),
        encounter('prism-toad-patrol', 'Prism Toad Patrol',
          { ...enemy('prism-toad', 'Prism Toad', 49,
            intent('mixed', 'Croak', block(9), frail(2)), hit('Lunge', 16), hit('Tongue Lash', 10)), randomStart: true }),
      ],
      elite: [
        encounter('alchemist-construct-fight', 'Alchemist Construct',
          enemy('alchemist-construct', 'Alchemist Construct', 74,
            intent('mixed', 'Corrosive Spray', attack(12), poison(3)),
            intent('mixed', 'Seal the Vat', block(11), frail(2)), hit('Twin Pistils', 10, 2))),
      ],
      boss: [
        {
          ...encounter('sovereign-of-shards-fight', 'Sovereign of Shards',
            enemy('sovereign-of-shards', 'Sovereign of Shards', 107,
              intent('summon', 'Raise a Reflection', { type: 'summon', enemyId: shard.id }),
              intent('mixed', 'Splinter Rain', attack(13), weak(2), frail(2)),
              intent('mixed', 'Silver Venom', attack(10), poison(4)),
              hit('Crownfall', 18))),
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
