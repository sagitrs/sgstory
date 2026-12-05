import { attackDamage, getEnemyIntent } from '../../src/engine/effects.js';
import { deepFreeze } from '../../src/engine/types.js';
import { inspectEraPlay } from '../../src/engine/world-era-combat.js';
import { dealEraDoors } from '../../src/engine/world-era-map.js';
import { currentEraEvent, currentEraNode, dispatchEra, eraDoorHints, eraReachable, eraReward, eraStock, eraUpgrade,
  resolveEraVerb } from '../../src/engine/world-era.js';
import { BLUEPRINT, BOX, CLASP, FREQUENCY_JAM, ordinaryEraRelic, RING } from '../../src/worlds/era-items.js';
import { fightAction } from './world-climb-policy.js';

const F = 'furnace-kin', D = 'dwarven', C = 'common', U = 'uncommon', R = 'rare';
const line = en => ({ en, 'zh-CN': en });
const op = (type, args = {}) => ({ type, ...args });
const gold = amount => op('gold', { amount });
const hp = (amount, perRemoval) => op('lose-hp', { amount, perRemoval });
const heal = amount => op('heal', { amount });
const gain = amount => op('max-hp', { amount });
const full = op('full-heal');
const card = cardId => op('card', { cardId });
const offer = (tier, { pool = 'class', choose = false, upgraded = false } = {}) => op('card-offer', { tier, pool, choose, upgraded });
const relic = (faction, tier, sameFaction = true) => op('relic', { faction, tier, sameFaction });
const give = (faction, ...tiers) => op('give', { faction, tiers });
const exchange = (faction, tiers, outputFaction, outputTier, count = 1) => op('exchange', { faction, tiers, outputFaction, outputTier, count });
const linked = itemId => op('linked', { itemId });
const upgrade = (count = 1, random = false) => op('upgrade', { count, random });
const remove = (filter, max = 1) => op('remove', { filter, max });
const choice = (id, target, ...effects) => ({ id, target,
  cost: effects.filter(effect => effect.type === 'lose-hp' || (effect.type === 'gold' && effect.amount < 0)),
  effects: effects.filter(effect => effect.type !== 'lose-hp' && !(effect.type === 'gold' && effect.amount < 0)), outcomeKey: id });
const hit = amount => ({ type: 'attack', name: 'Attack', effects: [op('attack', { amount })] });
const guard = amount => ({ type: 'block', name: 'Block', effects: [op('block', { amount })] });
const person = (id, group, hp, intents, aidSide, prize) => ({ id, group, name: line(id), lore: line(`Talk with ${id}.`),
  ...(hp && { combatProfile: { id, name: id, maxHp: hp, intents }, victoryOutcomeKey: `beat-${id}` }), ...(aidSide && { aidSide }), prize });
const solo = (id, group = id) => person(id, group, 24, [guard(4), hit(6)]);
const rival = (id, aidSide, prize) => person(id, id, 44, [hit(10), hit(8), guard(6)], aidSide, prize);
const pair = (a, b, group, prize) => [person(a, group, 26, [guard(4), hit(7)], null, prize),
  person(b, group, 36, [hit(9), hit(7), guard(5)], null, prize)];
const peaceful = (id, group = id) => person(id, group);
const aidChoices = cast => cast.map(({ id }) => choice(`aid-${id}`, id, hp(4), op('aid')));
function event(id, cast, fixture, choices) {
  const rivals = cast.filter(person => person.aidSide);
  return { id, intro: line('Something is happening here. Choose what to do.'), cast,
    fixtures: [{ id: fixture, lore: line(`Inspect ${fixture}.`) }], choices,
    hostileEdges: rivals.map((person, i) => [person.group, rivals[1 - i].group]),
    outcomes: Object.fromEntries(cast.filter(person => person.combatProfile).map(({ victoryOutcomeKey, prize }) =>
      [victoryOutcomeKey, { effects: prize ? [prize] : [] }])) };
}
const pot = [rival('mira', 'order', card('steam-vent')), rival('pipe-regulator', 'chaos', card('forge-tonic'))];
const toll = [rival('ironback', 'order', card('kiln-tap')), rival('rebel-scout', 'chaos', relic(F, C))];
function job(id, fixture, first, second, bonus) {
  const cast = [rival(first, 'order'), rival(second, 'chaos')];
  return event(id, cast, fixture, [...aidChoices(cast), bonus]);
}
const supply = [
  job('two-hands', 'valve', 'shelter-guard', 'valve-keeper', choice('brace-bypass', 'valve', hp(6), upgrade())),
  job('last-cart', 'ore-cart', 'guard-runner', 'rebel-scout', choice('bind-brake', 'ore-cart', gold(-25), card('brass-buckler'))),
  event('two-aprons', pair('guard-tutor', 'apprentice', 'school', card('slag-bomb')), 'shield', [
    choice('buy-lesson', 'guard-tutor', gold(-45), card('slag-bomb')), choice('hold-shield', 'apprentice', hp(5), upgrade()),
  ]),
  event('hammer', [], 'steam-hammer', [choice('hot-blank', 'steam-hammer', hp(6), upgrade()),
    choice('fit-pin', 'steam-hammer', gold(-35), relic(F, U)), choice('learn-rhythm', 'steam-hammer', card('kiln-tap'))]),
];

// Mechanical fixtures only. The locked bilingual content is a separate PR.
export const EVENTS = deepFreeze({
  kiln: {
    3: [
      event('researcher', [solo('torg', 'torg-family')], 'radio', [
        choice('trade-common', 'torg', exchange(F, [C], D, U)), choice('trade-uncommon', 'torg', exchange(F, [U], D, R)),
        choice('trade-rare', 'torg', exchange(F, [R], D, R, 2)), choice('drink', 'torg', gold(150), op('curse', { cardId: 'hungover' })),
      ]),
      event('patchwork-repairman', pair('bardin', 'battered-guard', 'bardin-workshop'), 'workbench', [
        choice('lend-a-hand', 'bardin', hp(7), upgrade()), choice('refit', 'bardin', gold(-60), remove(), upgrade()),
        choice('trade-card', 'bardin', give(F, C), offer(U, { pool: 'local', upgraded: true })),
      ]),
      event('scavenger-in-the-rubble', [rival('ironback')], 'tray', [
        choice('lift', 'ironback', hp(7), relic(F, C), gold(30)), choice('pay', 'ironback', gold(-45), relic(F, C)), choice('scrap', 'ironback', remove(), gold(25)),
      ]),
      event('watering-down-the-pot', pot, 'ladle', [
        choice('ration', 'mira', gold(-50), gain(6), heal(25)),
        choice('soup', 'mira', gold(-35), op('heal-roll', { outcomes: [{ heal: 15 }, { heal: 28, cardId: 'forge-tonic' }] })),
      ]),
    ],
    2: [
      event('trader', [solo('torg', 'torg-family')], 'capture-drum', [
        choice('salvage', 'torg', op('salvage', { faction: F, tiers: [C, U, R] })), choice('charity', 'torg', op('charity')),
      ]),
      event('chief-tech', [solo('bardin', 'bardin-workshop')], 'jig', [choice('joint-trade', 'bardin', exchange(D, [C], F, U), gold(50)),
        choice('take-clasp', 'bardin', hp(12), linked(CLASP)), choice('chief-heal', 'bardin', heal(15)), choice('chief-upgrade', 'bardin', upgrade())]),
      event('ironback-toll', toll, 'scales', [choice('toll', 'ironback', gold(-70), relic(F, U)),
        choice('trade-upgraded', 'ironback', remove('upgraded'), relic(F, U), heal(15))]),
      event('ration-ticket', [solo('mira')], 'ticket-punch', [choice('buy-ticket', 'mira', gold(-80), relic(D, U)),
        choice('carry-sack', 'mira', hp(10), gold(110), offer(U)), choice('ticket-soup', 'mira', heal(10))]),
    ],
    1: [
      event('two-wanderers', pair('daughter', 'family-guard', 'torg-family'), 'travel-pack', [
        choice('take-box', 'daughter', give(D, C, U, R), linked(BOX)), choice('directions', 'daughter', op('pass')),
      ]),
      event('last-manual', pair('bardin', 'apprentice', 'bardin-workshop'), 'manual', [
        choice('study', 'bardin', hp(10), upgrade(2)), choice('manual-trade', 'bardin', gold(-100), relic(D, R), remove()),
        choice('clasp-blueprint', 'bardin', linked(BLUEPRINT)),
      ]),
      event('monument-of-patches', [rival('ironback')], 'core-meter', [choice('buy-bearing', 'ironback', gold(-120), relic(F, R)),
        choice('take-ring', 'ironback', linked(RING)), choice('strip-cards', 'ironback', hp(5, true), remove('ordinary', 2))]),
      event('orphan-hearth', pair('mira', 'veteran-guard', 'mira'), 'stove', [choice('fund-hearth', 'mira', gold(-100), gain(10), heal(25)),
        choice('learn-rare', 'mira', hp(8), offer(R, { choose: true })), choice('rebuild-hearth', 'mira', exchange(null, [C], null, U), remove())]),
    ],
    0: [
      event('central-lab', [peaceful('old-researcher')], 'tapes', [choice('ordinary-lab', 'old-researcher', exchange(F, [C, U, R], D)),
        choice('decode', 'old-researcher', linked('decode'))]),
      event('cold-anvil', [peaceful('senior-apprentice', 'bardin-workshop'), peaceful('helper-guard', 'bardin-workshop')], 'anvil', [
        choice('mend', 'senior-apprentice', heal(25), upgrade()), choice('reforge', 'senior-apprentice', exchange(null, [C, U], null, 'next')),
        choice('anvil-rare', 'senior-apprentice', gold(-70), offer(R, { choose: true, upgraded: true })),
      ]),
      event('junk-shop', [peaceful('young-shopkeeper')], 'ironback-statue', [choice('return-ring', 'young-shopkeeper', linked('memorial'), full),
        choice('shop-uncommon', 'young-shopkeeper', gold(-90), relic(F, U, false)), choice('clean-up', 'young-shopkeeper', heal(20), remove('starter-or-curse'))]),
      event('smoking-canteen', [peaceful('mira'), peaceful('helper-guard', 'mira')], 'soup-pot', [choice('meal', 'mira', full),
        choice('prep-meal', 'mira', gold(-60), gain(8), upgrade(2, true)), choice('buy-rare', 'mira', gold(-100), relic(D, R))]),
    ],
    4: supply, 5: supply,
  },
  marsh: [
    job('second-passenger', 'planks', 'reedkeeper', 'shard-scout', choice('buy-shell', 'planks', gold(-25), card('opal-shell'))),
    job('two-timetables', 'beacon', 'ferryman', 'court-pilot', choice('splice-signal', 'beacon', hp(5), upgrade())),
    event('mirror-practice', pair('reed-tutor', 'pupil', 'reed-school', card('mirror-veil')), 'mirror', [
      choice('buy-practice', 'reed-tutor', gold(-45), card('mirror-veil')), choice('substitute', 'pupil', hp(5), upgrade()),
    ]),
    event('sunken-case', [], 'case', [choice('recover-knot', 'case', hp(7), relic('reedkeeper', C, false)),
      choice('buy-glass', 'case', gold(-55), relic('shard-court', U, false)), choice('take-dew', 'case', card('dew-draught'))]),
  ],
});

export const verb = (verbId, entityId = null, selection) => ({ type: 'VERB', verbId, entityId,
  ...(selection !== undefined && { selection }), confirmed: true });
export const stamp = (state, action) => ({ ...action, campaignId: state.campaignId, revision: state.revision });
export const step = (state, action, events = EVENTS, record) => dispatchEra(state, stamp(state, action), events, record);
export const end = { type: 'END_TURN' };

export function eraFightAction(state) {
  const action = fightAction(state);
  const { scene, items } = state;
  const jam = scene.combat.hand.find(card => card.cardId === FREQUENCY_JAM.id);
  if (!jam) return action;
  const { combat } = scene;
  const threat = enemy => getEnemyIntent(enemy).effects.reduce((value, effect) => value + (effect.type === 'attack' ?
    attackDamage(effect.amount, enemy, combat.player) * (effect.hits ?? 1) : effect.type === 'block' ? effect.amount * 0.75 :
    ['add-card', 'status', 'summon'].includes(effect.type) ? 5 : 0), 0);
  const target = combat.enemies.filter(enemy => enemy.hp > (enemy.statuses.poison ?? 0) &&
    !inspectEraPlay(scene, jam.id, enemy.id, items).reason).sort((a, b) => threat(b) - threat(a))[0];
  if (target && threat(target) >= (action.type === 'END_TURN' ? 4 : 14)) {
    return { type: 'PLAY_CARD', cardInstanceId: jam.id, targetId: target.id };
  }
  return action;
}

const cardValues = {
  'flash-boiler': 12, 'bellows-stance': 11, 'venom-flask': 10, 'war-drum': 9.5, 'blade-flurry': 9.5, 'heavy-hand': 9,
  'sundering-arc': 9, 'marked-cut': 8.5, 'twin-cut': 8, cleave: 8, grit: 7, 'iron-skin': 8, 'second-wind': 8,
  'shield-bash': 8, 'barbed-mail': 8, 'blade-dance': 10, 'dagger-flurry': 10, 'viper-strike': 9, 'venom-blade': 9,
  'bouncing-venom': 8, 'deadly-flask': 8, 'noxious-cloud': 9, 'fan-of-knives': 8, footwork: 9, backstab: 8,
  'leg-sweep': 8, 'slag-bomb': 8.5, 'kiln-tap': 8, 'glass-darts': 8, 'opal-shell': 8, 'mirror-veil': 8,
  'clear-reflux': 7.5, 'brass-brace': 7, 'prism-lattice': 8, 'quick-strain': 9,
  'breaching-blow': 8, neutralize: 8, 'smoke-step': 8, strike: 4, defend: 5,
};
const by = (array, score) => [...array].sort((a, b) => score(b) - score(a))[0];
const cardScore = (state, id) => (cardValues[id] ?? 5) - 1.9 * state.deck.filter(card => card.cardId === id).length;
const bestUpgrade = state => by(state.deck.filter(card => eraUpgrade(state, card.id)), card => cardValues[card.cardId] ?? 5)?.id;
const held = (state, faction) => state.items.filter(id => ordinaryEraRelic(id)?.faction === faction);

// Fixed policies. Neither policy reads combat RNG nor tries hypothetical plays.
// Only the named witness policies deliberately look for a particular arc.
export function eraAction(state, { policy = 'build', witness } = {}) {
  const { scene } = state;
  const build = policy !== 'starter', deliver = policy === 'deliver';
  const ready = (id, target = null, select) => resolveEraVerb(state, id, target, select, EVENTS).allowed;
  const event = currentEraEvent(state, EVENTS);
  const choose = (id, selection) => {
    const option = event?.choices.find(choice => choice.id === id);
    return option && ready(id, option.target, selection) ? verb(id, option.target, selection) : null;
  };
  if (scene.kind === 'base') return verb('enter');
  if (scene.kind === 'fight') return eraFightAction(state);
  if (scene.kind === 'reward') {
    const id = by(eraReward(state), id => cardScore(state, id));
    return verb('draft', null, build && cardScore(state, id) >= (state.deck.length < 15 ? 6.5 : 8.5) ? id : null);
  }
  if (scene.kind === 'district') {
    if (witness === 'ordinary-lab') return scene.address === 'central-lab' ?
      choose('ordinary-lab', { give: held(state, F)[0] }) ?? verb('next-floor') : verb('address', 'central-lab');
    if (build && state.items.includes(BOX)) return scene.address === 'central-lab' ? choose('decode') : verb('address', 'central-lab');
    if (build && state.items.includes(RING)) return scene.address === 'junk-shop' ? choose('return-ring') : verb('address', 'junk-shop');
    return verb('next-floor');
  }
  if (scene.kind === 'junction') {
    if (scene.world === 'kiln' && (state.stars.kiln === 6 || (witness === 'immediate-marsh' && state.stars.kiln === 2))) return verb('next-floor');
    if (scene.world === 'marsh' && state.stars.marsh !== 3) return verb('next-floor');
  }
  const reachable = eraReachable(state);
  if (reachable.length) {
    const hints = build ? eraDoorHints(state) : [];
    let desired = hints.find(hint => witness !== 'blueprint')?.id;
    if (!desired && witness && reachable[0].type === 'event') {
      const { world, star, r } = reachable[0];
      const wanted = witness === 'blueprint' ? ({ 2: 'chief-tech', 1: 'last-manual' })[star] :
        witness === 'charity' ? ({ 3: 'researcher', 2: 'trader' })[star] : null;
      const index = dealEraDoors(state.seed, world, star).indexOf(wanted);
      if (index >= 0 && r === (index < 2 ? 3 : 6)) desired = reachable[index % 2]?.id;
    }
    return verb('select-node', desired ?? reachable[0].id);
  }
  const { r, world } = currentEraNode(state);
  if (r === 4) {
    const stock = eraStock(state);
    if (deliver && ready('buy', 'good')) return verb('buy', 'good');
    const budget = state.gold - (deliver ? (world === 'kiln' ? 60 : 40) : 0);
    const score = offer => offer.kind === 'card' ? cardScore(state, offer.id) : ({ common: 6, uncommon: 9.5, rare: 13 })[offer.tier];
    const purchase = build && by(stock.filter(offer => offer.id && !offer.sold && offer.kind !== 'good' && offer.price <= budget), score);
    return purchase && score(purchase) >= 8 && ready('buy', purchase.slot) ? verb('buy', purchase.slot) : verb('pass');
  }
  if (r === 8 || r === 10) {
    const heal = resolveEraVerb(state, 'rest', null, null, EVENTS).params.heal;
    return verb('rest', null, build && heal < 13 ? bestUpgrade(state) ?? null : null);
  }
  if (r === 11) return deliver ? verb('deliver', world === 'kiln' ? 'crown-anvil' : 'prism-socket') :
    verb('attack', world === 'kiln' ? 'colossus' : 'sovereign');
  if (!build) return verb('pass');
  const up = { upgrade: [bestUpgrade(state)] };
  const spare = state.deck.find(card => card.cardId === 'strike' && !card.upgraded && card.id !== up.upgrade[0]);
  switch (event?.id) {
    case 'researcher':
      if (witness === 'charity') {
        const give = held(state, F)[0];
        if (give && ordinaryEraRelic(give).rarity === C) return choose('trade-common', { give }) ?? verb('pass');
      }
      return choose('drink') ?? verb('pass');
    case 'patchwork-repairman': return (!deliver && spare && state.gold >= 120 && choose('refit', { ...up, remove: [spare.id] })) ||
      (state.hp >= 30 && choose('lend-a-hand', up)) || verb('pass');
    case 'scavenger-in-the-rubble': return witness !== 'charity' && state.hp >= 30 && choose('lift') || verb('pass');
    case 'watering-down-the-pot': return state.hp < state.maxHP - 15 && choose('ration') || verb('pass');
    case 'trader': return (witness === 'charity' && choose('charity')) || verb('pass');
    case 'chief-tech': return (witness === 'blueprint' && choose('take-clasp')) || choose('chief-heal');
    case 'ration-ticket': return choose('ticket-soup');
    case 'two-wanderers': return (witness !== 'ordinary-lab' && choose('take-box', { give: held(state, D)[0] })) || verb('pass');
    case 'monument-of-patches': return witness !== 'blueprint' && choose('take-ring') || verb('pass');
    case 'last-manual': return choose('clasp-blueprint') || verb('pass');
    case 'hammer': return choose('learn-rhythm');
    case 'sunken-case': return choose('take-dew');
    default: return event?.choices.filter(choice => choice.id.startsWith('aid-')).map(choice => choose(choice.id)).find(Boolean) ?? verb('pass');
  }
}

export const WITNESS_POLICIES = ['custody', 'blueprint', 'charity', 'ordinary-lab', 'immediate-marsh'];
