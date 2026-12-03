import { DIAMOND_ROWS, deepFreeze } from '../engine/types.js';

const attack = (amount, hits) => hits === undefined ? { type: 'attack', amount } : { type: 'attack', amount, hits };
const block = amount => ({ type: 'block', amount });
const status = (stat, amount, target = 'self') => ({ type: 'status', status: stat, amount, target });
const draw = amount => ({ type: 'draw', amount });
const card = (id, name, rarity, type, cost, targetMode, effects, upgrade, flags = {}) =>
  ({ id, name, rarity, type, cost, targetMode, effects, upgrade, flags });

const cards = [
  card('kiln-tap', 'Kiln Tap', 'common', 'attack', 1, 'single-enemy',
    [attack(8)], { effects: [attack(11)] }),
  card('brass-buckler', 'Brass Buckler', 'common', 'skill', 1, 'self',
    [block(7)], { effects: [block(10)] }),
  card('slag-sweep', 'Slag Sweep', 'common', 'attack', 1, 'all-enemies',
    [attack(5)], { effects: [attack(8)] }),
  card('seam-splitter', 'Seam Splitter', 'common', 'attack', 1, 'single-enemy',
    [attack(5), status('vulnerable', 1, 'target')], { effects: [attack(7), status('vulnerable', 2, 'target')] }),
  card('sparks-in-hand', 'Sparks in Hand', 'common', 'skill', 0, 'self',
    [block(3)], { effects: [block(5)] }, { retain: true, exhaust: true }),
  card('bellows-stance', 'Bellows Stance', 'uncommon', 'power', 1, 'self',
    [status('strength', 2)], { effects: [status('strength', 3)] }),
  card('cooling-jacket', 'Cooling Jacket', 'uncommon', 'power', 1, 'self',
    [status('metallicize', 3)], { effects: [status('metallicize', 4)] }),
  card('cog-shower', 'Cog Shower', 'uncommon', 'attack', 1, 'all-enemies',
    [attack(3, 2)], { effects: [attack(4, 2)] }),
  card('foundry-apron', 'Foundry Apron', 'uncommon', 'skill', 1, 'self',
    [block(9), draw(1)], { effects: [block(12), draw(1)] }, { innate: true }),
  card('white-heat', 'White Heat', 'rare', 'attack', 2, 'single-enemy',
    [attack(19), status('vulnerable', 2, 'target')], { effects: [attack(25), status('vulnerable', 2, 'target')] },
    { ethereal: true }),
  card('backlash-plate', 'Backlash Plate', 'rare', 'power', 1, 'self',
    [status('thorns', 3)], { effects: [status('thorns', 5)] }),
  card('pour-the-crucible', 'Pour the Crucible', 'rare', 'attack', 2, 'all-enemies',
    [attack(12), status('vulnerable', 2, 'all-enemies')], { effects: [attack(16), status('vulnerable', 2, 'all-enemies')] },
    { exhaust: true }),
];

const intent = (type, name, ...effects) => ({ type, name, effects });
const hit = (name, amount, hits) => intent('attack', name, attack(amount, hits));
const guard = (name, amount) => intent('block', name, block(amount));
const enemy = (id, name, maxHp, ...intents) => ({ id, name, maxHp, intents });
const encounter = (id, name, ...enemies) => ({ id, name, enemies });

export const floor21Kiln = deepFreeze({
  id: 'floor21-kiln',
  floor: 21,
  name: 'Cinder Kiln',
  subtitle: 'Smelters, brass gears, and slag-forged constructs',
  theme: {
    palette: { background: '#271916', surface: '#49312b', accent: '#ff9b52', text: '#fff0db' },
    icon: 'anvil',
  },
  topology: {
    type: 'diamond-dag', rows: DIAMOND_ROWS,
    slots: { combat: ['slag-runner-patrol', 'twin-clinkers', 'valve-keeper-post'] },
  },
  pools: {
    cards,
    blessings: [
      {
        id: 'warm-anvil', name: 'Warm Anvil', scope: 'floor',
        description: 'Start each fight on this floor with 1 Strength.',
        hooks: { onCombatStart: [status('strength', 1)] },
      },
      {
        id: 'stoked-hearth', name: 'Stoked Hearth', scope: 'floor',
        description: 'Gain 2 Block at the end of each turn on this floor.',
        hooks: { onTurnEnd: [block(2)] },
      },
      {
        id: 'kiln-tithe', name: 'Kiln Tithe', scope: 'run',
        description: 'Gain 35 Gold now and draw 1 extra card at the start of every fight this run.',
        effects: [{ type: 'gold', amount: 35 }],
        hooks: { onCombatStart: [draw(1)] },
      },
    ],
    relics: [
      {
        id: 'lodged-rivet', name: 'Lodged Rivet',
        description: 'Start each fight with 1 Dexterity.',
        hooks: { onCombatStart: [status('dexterity', 1)] },
      },
      {
        id: 'safety-valve', name: 'Safety Valve',
        description: 'Gain 2 Block at the start of your turn.',
        hooks: { onTurnStart: [block(2)] },
      },
      {
        id: 'emberspoon', name: 'Emberspoon',
        description: 'Heal 1 HP at the end of your turn.',
        hooks: { onTurnEnd: [{ type: 'heal', amount: 1 }] },
      },
    ],
    enemies: {
      normal: [
        encounter('slag-runner-patrol', 'Slag Runner Patrol',
          enemy('slag-runner', 'Slag Runner', 30, hit('Scrape', 7), guard('Tuck In', 5), hit('Hot Kick', 11))),
        encounter('twin-clinkers', 'Twin Clinkers',
          enemy('clinker-red', 'Red Clinker', 17, hit('Chatter', 5), guard('Brace', 4)),
          enemy('clinker-ochre', 'Ochre Clinker', 16, guard('Brace', 4), hit('Clink', 6))),
        encounter('valve-keeper-post', 'Valve Keeper Post',
          enemy('valve-keeper', 'Valve Keeper', 33, hit('Wrench', 8),
            intent('debuff', 'Vent Smoke', status('weak', 1, 'target')), hit('Steam Jets', 4, 2))),
      ],
      elite: [
        encounter('furnace-warden-fight', 'Furnace Warden',
          enemy('furnace-warden', 'Furnace Warden', 54, hit('Grate Bash', 10),
            intent('mixed', 'Bank Coals', block(8), status('strength', 2)), hit('Rake Twice', 6, 2))),
      ],
      boss: [
        encounter('piston-colossus-fight', 'The Piston Colossus',
          enemy('piston-colossus', 'The Piston Colossus', 78,
            guard('Guard', 11),
            intent('buff', 'Charge', status('strength', 2)),
            hit('Heavy Slam', 18))),
      ],
    },
    events: [
      {
        id: 'borrowed-mold', name: 'The Borrowed Mold',
        description: 'A moldmaker offers to reforge one of your tools if you can hold the hot clamp.',
        choices: [
          { id: 'hold-clamp', name: 'Hold the Clamp', description: 'Lose 6 HP; upgrade a random eligible card.',
            effects: [{ type: 'lose-hp', amount: 6 }, { type: 'upgrade' }] },
          { id: 'sell-scrap', name: 'Sell the Scrap', description: 'Gain 18 Gold.',
            effects: [{ type: 'gold', amount: 18 }] },
        ],
      },
      {
        id: 'ash-toll', name: 'The Ash Toll',
        description: 'An automaton tends a warm bench beside a locked reliquary.',
        choices: [
          { id: 'pay-toll', name: 'Pay the Toll', description: 'Pay 30 Gold for a Kiln relic.',
            effects: [{ type: 'gold', amount: -30 }, { type: 'relic' }] },
          { id: 'warm-up', name: 'Warm Up', description: 'Heal 8 HP.', effects: [{ type: 'heal', amount: 8 }] },
          { id: 'walk-on', name: 'Walk On', description: 'Leave without taking anything.', effects: [] },
        ],
      },
    ],
  },
});

export default floor21Kiln;
