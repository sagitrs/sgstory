import { DIAMOND_ROWS, deepFreeze } from '../engine/types.js';
import { attack, block, card, draw, encounter, enemy, energy, guard, hit, intent, status } from './builders.js';

const cards = [
  { ...card('steam-vent', 'Steam Vent', 'common', 'skill', 0, 'all-enemies',
    [status('weak', 1, 'all-enemies')], { effects: [status('weak', 2, 'all-enemies')] }, { exhaust: true }),
    art: './assets/art/cards/steam-vent.webp' },
  { ...card('brass-buckler', 'Brass Buckler', 'common', 'skill', 1, 'self',
    [block(7)], { effects: [block(10)] }, { retain: true }),
    art: './assets/art/cards/brass-buckler.webp' },
  { ...card('kiln-tap', 'Kiln Tap', 'common', 'attack', 0, 'single-enemy',
    [attack(2), draw(1)], { effects: [attack(4), draw(1)] }),
    art: './assets/art/cards/kiln-tap.webp' },
  { ...card('slag-bomb', 'Slag Bomb', 'uncommon', 'attack', 1, 'all-enemies',
    [attack(9)], { effects: [attack(13)] }, { exhaust: true }),
    art: './assets/art/cards/slag-bomb.webp' },
  { ...card('forge-tonic', 'Forge Tonic', 'uncommon', 'skill', 1, 'self',
    [block(6), { type: 'heal', amount: 3 }], { effects: [block(9), { type: 'heal', amount: 4 }] }, { exhaust: true }),
    art: './assets/art/cards/forge-tonic.webp' },
  { ...card('brass-brace', 'Brass Brace', 'uncommon', 'skill', 1, 'self',
    [block(5), status('strength', 1)], { effects: [block(7), status('strength', 1)] }, { exhaust: true }),
    art: './assets/art/cards/brass-brace.webp' },
  { ...card('flash-boiler', 'Flash Boiler', 'rare', 'skill', 0, 'self',
    [energy(1), draw(2)], { effects: [energy(2), draw(2)] }, { exhaust: true }),
    art: './assets/art/cards/flash-boiler.webp' },
  { ...card('bellows-stance', 'Bellows Stance', 'rare', 'power', 1, 'self',
    [status('strength', 1), status('dexterity', 1)], { effects: [status('strength', 2), status('dexterity', 1)] }),
    art: './assets/art/cards/bellows-stance.webp' },
].map(def => ({ ...def, pool: 'world', floor: 21 }));

export const floor21Kiln = deepFreeze({
  id: 'floor21-kiln',
  floor: 21,
  name: 'Cinder Kiln',
  subtitle: 'Smelters, brass gears, and slag-forged constructs',
  theme: {
    palette: { background: '#271916', surface: '#49312b', accent: '#ff9b52', text: '#fff0db' },
    icon: 'anvil',
    art: './assets/art/worlds/f21-kiln.webp',
  },
  topology: {
    type: 'diamond-dag', rows: DIAMOND_ROWS,
    slots: { combat: ['slag-runner-patrol', 'twin-clinkers', 'valve-keeper-post'] },
  },
  pools: {
    cards,
    extraCards: [{
      ...card('kiln-brand', 'Kiln Brand', 'special', 'skill', 0, 'all-enemies',
        [energy(1), status('vulnerable', 2, 'all-enemies')],
        { effects: [energy(2), status('vulnerable', 2, 'all-enemies')] }, { innate: true, exhaust: true }),
      pool: 'world', floor: 21, art: './assets/art/cards/kiln-brand.webp',
    }],
    blessings: [
      {
        id: 'warm-anvil', name: 'Warm Anvil', scope: 'floor',
        description: 'Start each fight on this floor with 1 Strength.',
        hooks: { onCombatStart: [status('strength', 1)] },
      },
      {
        id: 'stoked-hearth', name: 'Stoked Hearth', scope: 'floor',
        description: 'Gain Kiln Brand. Gain 2 Block at the end of each turn on this floor.',
        effects: [{ type: 'card', cardId: 'kiln-brand' }],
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
        art: './assets/art/relics/lodged-rivet.webp',
        description: 'Start each fight with 1 Dexterity.',
        hooks: { onCombatStart: [status('dexterity', 1)] },
      },
      {
        id: 'safety-valve', name: 'Safety Valve',
        art: './assets/art/relics/safety-valve.webp',
        description: 'Gain 2 Block at the start of your turn.',
        hooks: { onTurnStart: [block(2)] },
      },
      {
        id: 'emberspoon', name: 'Emberspoon',
        art: './assets/art/relics/emberspoon.webp',
        description: 'Heal 1 HP at the end of your turn.',
        hooks: { onTurnEnd: [{ type: 'heal', amount: 1 }] },
      },
    ],
    enemies: {
      normal: [
        encounter('slag-runner-patrol', 'Slag Runner Patrol',
          { ...enemy('slag-runner', 'Slag Runner', 30, hit('Scrape', 7), guard('Tuck In', 5), hit('Hot Kick', 11)),
            art: './assets/art/enemies/slag-runner.webp' }),
        encounter('twin-clinkers', 'Twin Clinkers',
          { ...enemy('clinker-red', 'Red Clinker', 17, hit('Chatter', 5), guard('Brace', 4)),
            art: './assets/art/enemies/clinker-red.webp' },
          { ...enemy('clinker-ochre', 'Ochre Clinker', 16, guard('Brace', 4), hit('Clink', 6)),
            art: './assets/art/enemies/clinker-ochre.webp' }),
        encounter('valve-keeper-post', 'Valve Keeper Post',
          { ...enemy('valve-keeper', 'Valve Keeper', 33, hit('Wrench', 8),
            intent('debuff', 'Vent Smoke', status('weak', 1, 'target')), hit('Steam Jets', 4, 2)),
            art: './assets/art/enemies/valve-keeper.webp' }),
      ],
      elite: [
        encounter('furnace-warden-fight', 'Furnace Warden',
          { ...enemy('furnace-warden', 'Furnace Warden', 54, hit('Grate Bash', 10),
            intent('mixed', 'Bank Coals', block(8), status('strength', 2),
              { type: 'add-card', cardId: 'cinder-burn', pile: 'discardPile' }), hit('Rake Twice', 6, 2)),
            art: './assets/art/enemies/furnace-warden.webp' }),
      ],
      boss: [
        encounter('piston-colossus-fight', 'The Piston Colossus',
          { ...enemy('piston-colossus', 'The Piston Colossus', 78,
            guard('Guard', 11),
            intent('buff', 'Charge', status('strength', 2)),
            hit('Heavy Slam', 18)), art: './assets/art/enemies/piston-colossus.webp' }),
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
          { id: 'take-the-shackle', name: 'Take the Shackle', description: 'Gain a Kiln relic and the Iron Shackle Curse.',
            effects: [{ type: 'relic' }, { type: 'card', cardId: 'iron-shackle' }] },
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
