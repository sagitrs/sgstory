import { deepFreeze } from '../engine/types.js';
import { attack, block, card, draw, status } from './builders.js';
import { SHARED_STARTER_CARDS, starterDeck } from './starter.js';

const poison = (amount, target = 'target') => status('poison', amount, target);
const weak = (amount, target = 'target') => status('weak', amount, target);
const all = 'all-enemies';
const one = 'single-enemy';

const classCards = [
  // Poison bypasses Block; defense gives the stacks time to work.
  { ...card('venom-blade', 'Venom Blade', 'common', 'attack', 1, one,
    [attack(4), poison(2)], { effects: [attack(6), poison(3)] }),
    art: './assets/art/cards/venom-blade.webp' },
  { ...card('deadly-flask', 'Deadly Flask', 'common', 'skill', 1, one,
    [poison(3)], { effects: [poison(5)] }),
    art: './assets/art/cards/deadly-flask.webp' },
  { ...card('bouncing-venom', 'Bouncing Venom', 'uncommon', 'skill', 2, all,
    [poison(3, all)], { effects: [poison(5, all)] }),
    art: './assets/art/cards/bouncing-venom.webp' },
  { ...card('viper-strike', 'Viper Strike', 'common', 'attack', 1, one,
    [attack(3, 2), poison(1)], { effects: [attack(4, 2), poison(2)] }),
    art: './assets/art/cards/viper-strike.webp' },
  { ...card('noxious-cloud', 'Noxious Cloud', 'uncommon', 'skill', 2, all,
    [poison(2, all), block(5)], { cost: 1 }),
    art: './assets/art/cards/noxious-cloud.webp' },
  { ...card('plague-catalyst', 'Plague Catalyst', 'rare', 'skill', 2, one,
    [poison(5), weak(1)], { effects: [poison(7), weak(2)] }, { exhaust: true }),
    art: './assets/art/cards/plague-catalyst.webp' },

  // Cheap attacks and draw let the Rogue take more actions per turn.
  { ...card('quick-shiv', 'Quick Shiv', 'common', 'attack', 0, one,
    [attack(4)], { effects: [attack(6)] }),
    art: './assets/art/cards/quick-shiv.webp' },
  { ...card('fan-of-knives', 'Fan of Knives', 'common', 'attack', 2, all,
    [attack(4, 2)], { cost: 1 }),
    art: './assets/art/cards/fan-of-knives.webp' },
  { ...card('blade-dance', 'Blade Dance', 'common', 'attack', 1, one,
    [attack(4, 3)], { effects: [attack(5, 3)] }, { exhaust: true }),
    art: './assets/art/cards/blade-dance.webp' },
  { ...card('dagger-flurry', 'Dagger Flurry', 'uncommon', 'attack', 2, one,
    [attack(3, 4), draw(1)], { effects: [attack(4, 4), draw(2)] }),
    art: './assets/art/cards/dagger-flurry.webp' },
  { ...card('acrobatics', 'Acrobatics', 'uncommon', 'skill', 1, 'self',
    [draw(3)], { effects: [draw(4)] }),
    art: './assets/art/cards/acrobatics.webp' },
  { ...card('backstab', 'Backstab', 'rare', 'attack', 0, one,
    [attack(9)], { effects: [attack(13)] }, { innate: true, exhaust: true }),
    art: './assets/art/cards/backstab.webp' },

  // Retain helps line up Block and Weak with heavy enemy attacks.
  { ...card('footwork', 'Footwork', 'uncommon', 'power', 2, 'self',
    [status('dexterity', 2)], { cost: 1 }),
    art: './assets/art/cards/footwork.webp' },
  { ...card('blur-step', 'Blur Step', 'common', 'skill', 1, 'self',
    [block(7)], { effects: [block(10)] }, { retain: true }),
    art: './assets/art/cards/blur-step.webp' },
  { ...card('leg-sweep', 'Leg Sweep', 'uncommon', 'skill', 2, one,
    [block(10), weak(1)], { effects: [block(13), weak(2)] }),
    art: './assets/art/cards/leg-sweep.webp' },
  { ...card('caltrops', 'Caltrops', 'common', 'power', 1, 'self',
    [status('thorns', 1)], { effects: [status('thorns', 2)] }),
    art: './assets/art/cards/caltrops.webp' },
  { ...card('shadow-cloak', 'Shadow Cloak', 'rare', 'skill', 1, all,
    [block(6), weak(1, all), draw(1)], { effects: [block(8), weak(2, all), draw(1)] }, { exhaust: true }),
    art: './assets/art/cards/shadow-cloak.webp' },
  { ...card('evasive-roll', 'Evasive Roll', 'common', 'skill', 0, 'self',
    [block(3), draw(1)], { effects: [block(5), draw(1)] }, { exhaust: true, ethereal: true }),
    art: './assets/art/cards/evasive-roll.webp' },
];

const id = 'rogue';
const starter = [
  { ...card('neutralize', 'Neutralize', 'starter', 'attack', 0, one,
    [attack(3), weak(1)], { effects: [attack(4), weak(2)] }), art: './assets/art/cards/neutralize.webp' },
  { ...card('smoke-step', 'Smoke Step', 'starter', 'skill', 1, one,
    [block(7), weak(1)], { effects: [block(10), weak(2)] }), art: './assets/art/cards/smoke-step.webp' },
];

export const ROGUE = deepFreeze({
  id, name: 'Rogue', defaultUnlocked: true, maxHp: 70, gold: 99, maxEnergy: 3, drawPerTurn: 5, maxHandSize: 10,
  art: './assets/art/heroes/rogue.webp',
  starterCards: [...SHARED_STARTER_CARDS, ...starter.map(def => ({ ...def, pool: 'starter', heroId: id }))],
  starterDeck: starterDeck(5, 'neutralize', 'smoke-step'),
  classCards: classCards.map(def => ({ ...def, pool: 'class', heroId: id })),
});
