import { deepFreeze } from '../engine/types.js';
import { attack, block, card, draw, energy, status } from './builders.js';
import { SHARED_STARTER_CARDS, starterDeck } from './starter.js';

const vulnerable = (amount, target = 'target') => status('vulnerable', amount, target);
const classCards = [
  // Strength amplifies every hit, and Ritual pays off in longer fights.
  { ...card('grit', 'Grit', 'common', 'skill', 1, 'self',
    [status('strength', 2)], { effects: [status('strength', 3)] }, { exhaust: true }),
    art: './assets/art/cards/grit.webp' },
  { ...card('twin-cut', 'Twin Cut', 'common', 'attack', 1, 'single-enemy',
    [attack(4, 2)], { effects: [attack(6, 2)] }),
    art: './assets/art/cards/twin-cut.webp' },
  { ...card('cleave', 'Cleave', 'common', 'attack', 1, 'all-enemies',
    [attack(7)], { effects: [attack(10)] }),
    art: './assets/art/cards/cleave.webp' },
  { ...card('war-drum', 'War Drum', 'uncommon', 'power', 2, 'self',
    [status('ritual', 1)], { cost: 1 }),
    art: './assets/art/cards/war-drum.webp' },
  { ...card('blade-flurry', 'Blade Flurry', 'rare', 'attack', 2, 'single-enemy',
    [attack(3, 4)], { effects: [attack(4, 4)] }),
    art: './assets/art/cards/blade-flurry.webp' },

  // Vulnerable and cycling set up efficient burst turns.
  { ...card('opening', 'Opening', 'common', 'skill', 0, 'single-enemy',
    [vulnerable(1), draw(1)], { effects: [vulnerable(2), draw(1)] }, { exhaust: true }),
    art: './assets/art/cards/opening.webp' },
  { ...card('marked-cut', 'Marked Cut', 'common', 'attack', 1, 'single-enemy',
    [attack(6), vulnerable(1)], { effects: [attack(8), vulnerable(2)] }),
    art: './assets/art/cards/marked-cut.webp' },
  { ...card('riposte', 'Riposte', 'common', 'attack', 1, 'single-enemy',
    [attack(3), block(4), draw(1)], { effects: [attack(5), block(5), draw(1)] }),
    art: './assets/art/cards/riposte.webp' },
  { ...card('heavy-hand', 'Heavy Hand', 'uncommon', 'attack', 2, 'single-enemy',
    [attack(19)], { effects: [attack(26)] }),
    art: './assets/art/cards/heavy-hand.webp' },
  { ...card('sundering-arc', 'Sundering Arc', 'uncommon', 'attack', 2, 'all-enemies',
    [attack(8), vulnerable(1, 'all-enemies')], { effects: [attack(11), vulnerable(2, 'all-enemies')] }),
    art: './assets/art/cards/sundering-arc.webp' },
  { ...card('focus', 'Focus', 'uncommon', 'skill', 1, 'self',
    [draw(3)], { effects: [draw(4)] }),
    art: './assets/art/cards/focus.webp' },
  { ...card('second-wind', 'Second Wind', 'rare', 'skill', 0, 'self',
    [energy(2)], { effects: [energy(2), draw(1)] }, { exhaust: true }),
    art: './assets/art/cards/second-wind.webp' },

  // Guard and persistent defenses buy time for scaling or Thorns.
  { ...card('brace', 'Brace', 'common', 'skill', 1, 'self',
    [block(8)], { effects: [block(11)] }),
    art: './assets/art/cards/brace.webp' },
  { ...card('hold-fast', 'Hold Fast', 'common', 'skill', 1, 'self',
    [block(6), draw(1)], { effects: [block(9), draw(1)] }, { retain: true }),
    art: './assets/art/cards/hold-fast.webp' },
  { ...card('shield-bash', 'Shield Bash', 'common', 'attack', 1, 'single-enemy',
    [attack(4), block(5)], { effects: [attack(6), block(7)] }),
    art: './assets/art/cards/shield-bash.webp' },
  { ...card('iron-skin', 'Iron Skin', 'uncommon', 'power', 1, 'self',
    [status('metallicize', 2)], { effects: [status('metallicize', 4)] }),
    art: './assets/art/cards/iron-skin.webp' },
  { ...card('barbed-mail', 'Barbed Mail', 'uncommon', 'power', 1, 'self',
    [status('thorns', 2)], { effects: [status('thorns', 4)] }),
    art: './assets/art/cards/barbed-mail.webp' },
  { ...card('shield-wall', 'Shield Wall', 'rare', 'skill', 2, 'all-enemies',
    [block(14), status('weak', 1, 'all-enemies'), status('dexterity', 1)],
    { effects: [block(17), status('weak', 2, 'all-enemies'), status('dexterity', 1)] }, { exhaust: true }),
    art: './assets/art/cards/shield-wall.webp' },
];

const id = 'warrior';

export const WARRIOR = deepFreeze({
  id, name: 'Warrior', defaultUnlocked: true, maxHp: 80, gold: 99, maxEnergy: 3, drawPerTurn: 5, maxHandSize: 10,
  art: './assets/art/heroes/warrior.webp',
  starterCards: [...SHARED_STARTER_CARDS, {
    ...card('breaching-blow', 'Breaching Blow', 'starter', 'attack', 2, 'single-enemy',
      [attack(8), vulnerable(2)], { effects: [attack(10), vulnerable(3)] }),
    pool: 'starter', heroId: id, art: './assets/art/cards/breaching-blow.webp',
  }],
  starterDeck: starterDeck(4, 'breaching-blow'),
  classCards: classCards.map(def => ({ ...def, pool: 'class', heroId: id })),
});
