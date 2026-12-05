import { attackDamage, getEnemyIntent } from '../../src/engine/effects.js';
import { ERA_EVENTS } from '../../src/engine/world-era-events.js';
import { inspectEraPlay } from '../../src/engine/world-era-combat.js';
import { dealEraDoors } from '../../src/engine/world-era-map.js';
import { currentEraEvent, currentEraNode, dispatchEra, eraDoorHints, eraReachable, eraReward, eraStock, eraUpgrade,
  resolveEraVerb } from '../../src/engine/world-era.js';
import { BLUEPRINT, BOX, CLASP, FREQUENCY_JAM, ordinaryEraRelic, RING } from '../../src/worlds/era-items.js';
import { fightAction } from './world-climb-policy.js';

const F = 'furnace-kin', D = 'dwarven', C = 'common';
export const EVENTS = ERA_EVENTS;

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
