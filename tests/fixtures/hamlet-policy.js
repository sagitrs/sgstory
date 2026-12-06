import assert from 'node:assert/strict';
import { createHamlet, currentHamletEvent, dispatchWorldsV6, hamletQuotes, hamletReachable, hamletStock,
  quoteReturn, resolveHamletVerb } from '../../src/engine/hamlet-run.js';
import { isHamletCardUpgradable, classifyHamletRelic, instructionAllows, hamletCardDefinition } from '../../src/worlds/hamlet-rules.js';
import { BOX, CLASP, ordinaryEraRelic, RING } from '../../src/worlds/era-items.js';
import { eraFightAction } from './world-era-policy.js';

export const heroes = ['warrior', 'rogue'];
export const start = (seed = 0, heroId = 'warrior') => createHamlet({ seed, heroId });
export const sceneOf = state => state.activeLeg?.scene ?? { kind: 'base' };
export const stamp = (state, command) => ({ ...command, campaignId: state.campaignId, revision: state.revision });
export const verb = (verbId, entityId = null, selection) => ({ type: 'VERB', verbId, entityId, confirmed: true,
  ...(selection !== undefined && { selection }) });
export const step = (state, command) => dispatchWorldsV6(state, stamp(state, command));
export const act = (state, ...args) => step(state, verb(...args));
export const embark = (state, destination = 'kiln', loadout = {}, routeKind = 'chronicle') =>
  act(state, 'embark', destination, { routeKind, loadout });
export const recall = (state, options = {}) => {
  const { legId, reason } = quoteReturn(state);
  return step(state, { type: 'RETURN', legId, reason, confirmed: true, ...options });
};
export const at = (state, kind, row) => sceneOf(state).kind === kind && (row === undefined ||
  (kind === 'map' ? hamletReachable(state)[0]?.r : sceneOf(state).r) === row);
export const eventVerb = (state, id, selection = null) => {
  const choice = currentHamletEvent(state)?.choices.find(choice => choice.id === id);
  return choice ? verb(id, choice.target ?? null, selection) : null;
};
export const choose = (state, id, selection) => {
  const command = eventVerb(state, id, selection);
  assert.ok(command, `missing ${id}`);
  return step(state, command);
};
export const select = (state, col = 0) => act(state, 'select-node', hamletReachable(state).find(node => node.col === col).id);

const ratings = {
  'flash-boiler': 12, 'bellows-stance': 11, 'venom-flask': 10, 'war-drum': 10, 'blade-flurry': 10, 'heavy-hand': 9,
  'sundering-arc': 9, 'marked-cut': 8.5, 'twin-cut': 8, cleave: 8, grit: 7, 'iron-skin': 8, 'second-wind': 8,
  'shield-bash': 8, 'barbed-mail': 8, 'blade-dance': 10, 'dagger-flurry': 10, 'viper-strike': 9, 'venom-blade': 9,
  'bouncing-venom': 8, 'deadly-flask': 8, 'noxious-cloud': 9, 'fan-of-knives': 8, footwork: 9, backstab: 8,
  'leg-sweep': 8, 'slag-bomb': 8.5, 'kiln-tap': 8, 'glass-darts': 8, 'opal-shell': 8, 'mirror-veil': 8,
  'clear-reflux': 7.5, 'brass-brace': 7, 'prism-lattice': 8, 'quick-strain': 9,
  'breaching-blow': 8, neutralize: 8, 'smoke-step': 8, strike: 4, defend: 5,
};
const value = id => ratings[id] ?? 5;
const best = (list, score) => [...list].sort((a, b) => score(b) - score(a))[0];
const rated = (leg, id) => value(id) - 1.9 * leg.deck.filter(card => card.cardId === id).length;
export const bestUpgrade = state => best(state.activeLeg.deck.filter(card => isHamletCardUpgradable(card)), card => value(card.cardId))?.id;
const tierScore = { common: 6, uncommon: 9.5, rare: 13 };
export function loadoutFor(state, { principal = Math.min(state.base.treasury, 100), activeKeepsake } = {}) {
  const { base } = state;
  const extras = [...base.vaultCards, ...base.core.filter(card => card.upgraded)].filter(card =>
    instructionAllows(base.tracks.instruction, { rarity: hamletCardDefinition(card.cardId).rarity === 'starter' ? 'common' :
      hamletCardDefinition(card.cardId).rarity, upgraded: card.upgraded }));
  const chosen = extras.sort((a, b) => value(b.cardId) - value(a.cardId)).slice(0, 2);
  const relic = best(base.vaultRelics.filter(id => classifyHamletRelic(id).rarity === 'common'), id =>
    ordinaryEraRelic(id)?.faction === 'dwarven' ? 1 : 0);
  return { principal, vaultCardIds: chosen.filter(card => base.vaultCards.includes(card)).map(card => card.id),
    upgradedStarterIds: chosen.filter(card => base.core.includes(card)).map(card => card.id), relicIds: relic ? [relic] : [],
    activeKeepsake: activeKeepsake === undefined ? [CLASP, RING].find(id => base.keepsakes.includes(id)) ?? null : activeKeepsake };
}

function tryChoice(state, id, selection) {
  const command = eventVerb(state, id, selection);
  if (command && resolveHamletVerb(state, id, command.entityId, selection).allowed) return command;
}
export function policy(state, { elite = false, deliver = false, custody, shop = true } = {}) {
  const leg = state.activeLeg;
  const { kind, draft } = leg.scene;
  const { world, deck, combatItems, hp } = leg;
  const gold = leg.principalLeft + leg.earnedLeft;
  if (kind === 'fight') return eraFightAction({ scene: leg.scene, heroId: state.heroId, items: combatItems });
  if (kind === 'clear' || kind === 'reward') {
    const id = best(draft, id => rated(leg, id));
    const pick = id && rated(leg, id) >= (deck.length < 15 ? 6.5 : 8.5) ? id : null;
    if (kind === 'reward') return verb('draft', null, pick);
    return { type: 'RETURN', confirmed: true, legId: leg.legId, reason: leg.scene.outcome, finalDraftCardId: pick,
      commissionRelicId: leg.scene.commissionRelics[0] ?? null };
  }
  const reachable = hamletReachable(state);
  if (reachable.length) {
    const desired = custody === 'box' ? 'travel-pack' : custody === 'ring' ? 'copper-ring' : null;
    const node = (desired && reachable.find(node => node.hint === desired)) ||
      (elite && reachable.find(node => node.type === 'elite')) || reachable[0];
    return verb('select-node', node.id);
  }
  if (kind === 'shop') {
    const stock = hamletStock(state);
    const good = stock.find(offer => offer.kind === 'good');
    if (deliver && !good.sold && !good.unavailable && gold >= good.price) return verb('buy', good.slot);
    const budget = gold - (deliver ? hamletQuotes(state).deliver.total : 0);
    const score = offer => offer.kind === 'card' ? rated(leg, offer.id) : tierScore[offer.tier];
    const offer = shop && best(stock.filter(offer => !offer.sold && !offer.unavailable && offer.kind !== 'good' && offer.price <= budget), score);
    return offer && score(offer) >= 8 ? verb('buy', offer.slot) : verb('pass');
  }
  if (kind === 'rest') return verb('rest', null, state.base.maxHP - hp < 13 ? bestUpgrade(state) ?? null : null);
  if (kind === 'endpoint' || leg.transit) {
    const { duel, deliver: quote } = hamletQuotes(state);
    return deliver && gold >= quote.total ? verb('deliver', world === 'kiln' ? 'crown-anvil' : 'prism-socket') : verb('duel', duel.championId);
  }
  const event = currentHamletEvent(state);
  const pick = (id, sel) => tryChoice(state, id, sel);
  const up = bestUpgrade(state);
  const upgrade = up && { upgrade: [up] };
  let choice;
  switch (event?.id) {
    case 'researcher': choice = pick('drink'); break;
    case 'patchwork-repairman': choice = hp >= 30 && upgrade && pick('lend-a-hand', upgrade); break;
    case 'scavenger-in-the-rubble': choice = hp >= 30 && pick('lift'); break;
    case 'watering-down-the-pot': choice = hp < state.base.maxHP - 15 && pick('ration'); break;
    case 'trader': choice = pick('charity'); break;
    case 'chief-tech': choice = custody === 'clasp' && pick('take-clasp') || pick('chief-heal'); break;
    case 'ration-ticket': choice = pick('ticket-soup'); break;
    case 'two-wanderers': {
      const give = combatItems.find(id => ordinaryEraRelic(id)?.faction === 'dwarven');
      choice = give && pick('take-box', { give });
      break;
    }
    case 'monument-of-patches': choice = pick('take-ring'); break;
    case 'last-manual': choice = pick('clasp-blueprint'); break;
    case 'hammer': choice = pick('learn-rhythm'); break;
    case 'sunken-case': choice = pick('take-dew'); break;
    case 'splint-bench': choice = pick('splint'); break;
    case 'hold-drill': choice = pick('drill'); break;
    case 'breach-drill': choice = pick(deliver ? 'drill' : 'leave'); break;
    case 'field-anvil': choice = upgrade && pick('repair', upgrade); break;
    default: choice = event?.choices.filter(c => c.id.startsWith('aid-')).map(c => pick(c.id)).find(Boolean);
  }
  if (kind === 'event') return choice || verb('pass');
  assert.fail(`unhandled ${kind}`);
}
export function until(state, stop, options, override) {
  for (let i = 0; i < 4000; i++) {
    if (stop(state)) return state;
    assert.ok(state.activeLeg, `${state.heroId} seed ${state.seed}: ${state.lastReturn?.reason} before checkpoint`);
    state = step(state, override?.(state) ?? policy(state, options));
  }
  assert.fail('checkpoint did not terminate');
}
export const toCamp = (state, options, override) => until(state, s => !s.activeLeg, options, override);
export const districtHandback = (state, item) => {
  assert.ok(state.base.keepsakes.includes(item) && state.stars.kiln === 0);
  state = embark(state, 'kiln');
  state = act(state, 'address', item === BOX ? 'central-lab' : 'junk-shop');
  return choose(state, item === BOX ? 'decode' : 'return-ring');
};
