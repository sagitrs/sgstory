import assert from 'node:assert/strict';
import { createCustomRun, currentCustomEvent, customCache, customDraft, customQuotes, customReachable, customStock,
  dispatchCustom, resolveCustomOp } from '../../src/engine/custom-run.js';
import { composePacks, CUSTOM_DEAL_RULES, customRngForFloor, dealFloorFromPacks } from '../../src/engine/floor-pack-deal.js';
import { eraUpgrade } from '../../src/engine/pack-event-plan.js';
import { BOX, FREQUENCY_JAM, ordinaryEraRelic, RING } from '../../src/worlds/era-items.js';
import { CUSTOM_SELECTABLE_PACK_IDS } from '../../src/worlds/floor-card-packs.js';
import { eraFightAction } from './world-era-policy.js';

export const districtMix = ['f21-0', 'f21-1'];
export const generationMix = ['f21-1', 'f21-3'];
export const crossMix = ['f21-3', 'f22-3'];
export const mixes = [generationMix, districtMix, crossMix, CUSTOM_SELECTABLE_PACK_IDS];
export const heroes = ['warrior', 'rogue'];
export const at = (state, r, kind = 'map') => state.scene.kind === kind && state.scene.r === r;
export const resultOf = state => state.scene.result;
export const start = (seed, packIds = districtMix, heroId = 'warrior') => createCustomRun({ seed, packIds, heroId });
export const choice = (state, id, selection = null) => {
  const option = currentCustomEvent(state)?.choices.find(c => c.id === id);
  assert.ok(option, `missing choice ${id}`);
  return ['choice', id, option.target ?? null, selection];
};
export const held = (state, faction) => state.items.find(id => ordinaryEraRelic(id)?.faction === faction);
export const dealtRows = ({ seed, packIds }) => dealFloorFromPacks(composePacks(packIds), customRngForFloor(seed, packIds), CUSTOM_DEAL_RULES).internal.rows;
export function door(state, eventId) {
  const node = dealtRows(state)[state.scene.r - 1].find(node => node.card?.eventId === eventId);
  assert.ok(node, `seed ${state.seed}: ${eventId} not dealt at row ${state.scene.r}`);
  return ['node', node.r, node.col];
}
export const fight = state => {
  const op = eraFightAction(state);
  return op.type === 'END_TURN' ? ['end'] : ['play', op.cardInstanceId, op.targetId];
};

const ratings = {
  'flash-boiler': 12, 'bellows-stance': 11, 'venom-flask': 10, 'war-drum': 10, 'blade-flurry': 10, 'heavy-hand': 9,
  'sundering-arc': 9, 'marked-cut': 8.5, 'twin-cut': 8, cleave: 8, grit: 7, 'iron-skin': 8, 'second-wind': 8,
  'shield-bash': 8, 'barbed-mail': 8, 'blade-dance': 10, 'dagger-flurry': 10, 'viper-strike': 9, 'venom-blade': 9,
  'bouncing-venom': 8, 'deadly-flask': 8, 'noxious-cloud': 9, 'fan-of-knives': 8, footwork: 9, backstab: 8,
  'leg-sweep': 8, 'slag-bomb': 8.5, 'kiln-tap': 8, 'glass-darts': 8, 'opal-shell': 8, 'mirror-veil': 8,
  'clear-reflux': 7.5, 'brass-brace': 7, 'prism-lattice': 8, 'quick-strain': 9,
  'breaching-blow': 8, neutralize: 8, 'smoke-step': 8, strike: 4, defend: 5,
};
const valueOf = id => ratings[id] ?? 5;
const rated = (state, id) => valueOf(id) - 1.9 * state.deck.filter(card => card.cardId === id).length;
const best = (list, score) => [...list].sort((a, b) => score(b) - score(a))[0];
const upgrade = state => best(state.deck.filter(card => eraUpgrade(state, card.id)), card => valueOf(card.cardId))?.id;

function eventOp(state) {
  const event = currentCustomEvent(state);
  const attempt = (id, selection = null) => {
    const option = event.choices.find(c => c.id === id);
    if (!option) return null;
    const op = choice(state, id, selection);
    return resolveCustomOp(state, op).allowed ? op : null;
  };
  switch (event.id) {
    case 'researcher': return attempt('drink');
    case 'patchwork-repairman': {
      const up = upgrade(state);
      const remove = state.deck.find(card => card.cardId === 'strike' && card.id !== up)?.id;
      return (up && remove && attempt('refit', { upgrade: [up], remove: [remove] })) || (up && attempt('lend-a-hand', { upgrade: [up] }));
    }
    case 'trader': return attempt('charity');
    case 'monument-of-patches': return attempt('take-ring');
    case 'junk-shop': return state.items.includes(RING) ? attempt('return-ring') : null;
    case 'central-lab': return state.items.includes(BOX) ? attempt('decode') : null;
    case 'two-wanderers': return attempt('take-box', held(state, 'dwarven') ? { give: held(state, 'dwarven') } : null);
    case 'chief-tech': return attempt('take-clasp') ?? attempt('chief-heal');
    case 'ration-ticket': return attempt('ticket-soup');
    case 'watering-down-the-pot': return attempt('ration');
    case 'orphan-hearth': return attempt('fund-hearth');
    case 'smoking-canteen': return attempt('prep-meal');
    case 'hammer': return attempt('learn-rhythm');
    case 'sunken-case': return attempt('take-dew');
    default: return event.choices.filter(c => c.id.startsWith('aid-')).map(c => attempt(c.id)).find(Boolean);
  }
}

// The simulation policy uses only the visible projection, never the private
// deal, combat RNG, hypothetical transitions or a retry of any run.
export function customPolicy(state, { deliver = false, elite = false, engage = false, shop = false, cacheFaction } = {}) {
  const { kind } = state.scene;
  switch (kind) {
    case 'map': {
      const nodes = customReachable(state);
      const { r, col } = (elite && nodes.find(node => node.type === 'elite')) || nodes[0];
      return ['node', r, col];
    }
    case 'fight': return fight(state);
    case 'event': return (engage && eventOp(state)) || ['pass'];
    case 'shop': {
      const stock = customStock(state);
      if (deliver && !stock[0].sold) return ['buy', 'good'];
      if (shop) {
        const budget = state.gold - (deliver ? customQuotes(state).deliver.gold + 10 : 0);
        const rate = entry => entry.kind === 'card' ? rated(state, entry.id) : ({ common: 6, uncommon: 9.5, rare: 13 })[entry.tier];
        const offer = best(stock.filter(entry => entry.kind !== 'good' && entry.id && !entry.sold && entry.price <= budget), rate);
        if (offer && rate(offer) >= 8) return ['buy', offer.slot];
      }
      return ['pass'];
    }
    case 'rest': return ['rest', state.maxHP - state.hp < 13 ? upgrade(state) ?? null : null];
    case 'endpoint': return deliver ? ['deliver'] : ['attack', customQuotes(state).duel.championId];
    case 'reward': {
      const cache = customCache(state);
      if (cache.length) return ['cache', cache.find(id => ordinaryEraRelic(id).faction === cacheFaction) ?? cache[0]];
      const id = best(customDraft(state), id => rated(state, id));
      return ['draft', rated(state, id) >= (state.deck.length < 15 ? 6.5 : 8.5) ? id : null];
    }
    default: assert.fail(`unhandled phase ${kind}`);
  }
}

export function until(state, stop, options = {}, override) {
  for (let i = 0; i < 8320; i++) {
    if (stop(state)) return state;
    assert.ok(!resultOf(state), `seed ${state.seed}: ${resultOf(state)} before checkpoint`);
    state = dispatchCustom(state, override?.(state) ?? customPolicy(state, options));
  }
  assert.fail('checkpoint did not terminate');
}

export function boxRoute(packIds = districtMix, seed = 10, heroId = 'warrior') {
  let state = until(start(seed, packIds, heroId), s => at(s, 3), { cacheFaction: 'dwarven' });
  state = dispatchCustom(state, door(state, 'two-wanderers'));
  return dispatchCustom(state, choice(state, 'take-box', { give: held(state, 'dwarven') }));
}
export function memoryRoute(heroId = 'warrior') {
  let state = until(start(0, districtMix, heroId), s => at(s, 3));
  state = dispatchCustom(state, door(state, 'monument-of-patches'));
  return dispatchCustom(state, choice(state, 'take-ring'));
}
export function serve(state, r, eventId, options = {}) {
  const ready = until(state, s => at(s, r), options);
  return dispatchCustom(ready, door(ready, eventId));
}

export const inHand = (state, cardId) => state.scene.combat?.hand.find(card => card.cardId === cardId);
export const mixedRival = () => serve(start(9, crossMix), 3, 'two-timetables');
export function mixedAidFight() {
  const room = mixedRival();
  const aid = dispatchCustom(room, choice(room, 'aid-ferryman'));
  return dispatchCustom(until(aid, s => at(s, 5, 'fight')), ['end']);
}
export const jamFight = () => until(boxRoute(), s => at(s, 5, 'fight') && inHand(s, FREQUENCY_JAM.id), {},
  s => at(s, 5, 'fight') ? ['end'] : null);
export const constructFight = () => dispatchCustom(until(boxRoute(['f21-1', 'f22-3'], 46), s => at(s, 7)), ['node', 7, 1]);
export function claspFight() {
  const room = serve(start(3, ['f21-2']), 3, 'chief-tech');
  return until(dispatchCustom(room, choice(room, 'take-clasp')), s => at(s, 5, 'fight'));
}
export const halfClaspFight = () => until(claspFight(), s => s.hp * 2 <= s.maxHP, {}, () => ['end']);