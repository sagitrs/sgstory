import { createRun, dispatch } from '../../src/engine/run.js';

// A save-valid combat, with a large enough deck to test touch scrolling.
export function inspectorCombat() {
  let state = createRun({ seed: 'inspector-s11', heroId: 'warrior' });
  state = dispatch(state, { type: 'EMBARK', nodeId: 'portal-f21', heroId: 'warrior' });
  state = dispatch(state, { type: 'CHOOSE_BLESSING', blessingId: 'kiln-tithe' });
  const add = (cardId, upgraded = false) => ({ id: `card-${state.nextCardId++}`, cardId, upgraded });
  state.deck.push(add('strike', true), add('brass-brace', true), add('bellows-stance'), add('flash-boiler'),
    add('forge-tonic'), add('greed-debt'), add('kiln-brand', true), add('iron-shackle'), add('brass-brace'));
  state.relics.push('lodged-rivet', 'lodged-rivet', 'safety-valve', 'emberspoon', 'mirror-bead');
  state = dispatch(state, { type: 'SELECT_NODE', nodeId: 'f21-r1-n0' });
  // Separate the piles so a membership leak cannot pass as a correct count.
  const take = (id, upgraded = false) => state.deck.find(card => card.cardId === id && card.upgraded === upgraded);
  const hand = [take('defend'), take('strike')];
  const powers = [take('bellows-stance')];
  const discardPile = [take('forge-tonic')];
  const exhaustPile = [take('flash-boiler')];
  const others = [...hand, ...powers, ...discardPile, ...exhaustPile];
  Object.assign(state.combat, { hand, powers, discardPile, exhaustPile,
    drawPile: state.deck.filter(card => !others.includes(card)) });
  return state;
}

// Three same-name, same-cost, same-count ties in each of two upgrade states.
// The fixture IDs are not in the translation catalog, so they also tie in zh.
export function secrecyStates() {
  const state = inspectorCombat();
  const strike = state.combat.cards.find(def => def.id === 'strike');
  const ids = ['twin-b', 'twin-c', 'twin-a'];
  state.combat.cards = [...state.combat.cards, ...ids.map(id => ({ ...strike, id, name: 'Twin' }))];
  state.combat.drawPile.push(...ids.flatMap((cardId, i) => [false, true].map(upgraded => ({
    id: `card-${80 + i + (upgraded ? 10 : 0)}`, cardId, upgraded,
  }))), { id: 'temp-40', cardId: 'dazed', upgraded: false });
  const draw = state.combat.drawPile;
  const permute = drawPile => ({ ...state, combat: { ...state.combat, drawPile } });
  return [state, permute([...draw].reverse()), permute([...draw.filter((_, i) => i % 2), ...draw.filter((_, i) => !(i % 2))]),
    permute([...draw.slice(10), ...draw.slice(0, 10)])];
}

export const drawQueries = () => ['all', 'attack', 'skill', 'power', 'status', 'curse'].flatMap(primary =>
  ['any', 'class', '21', '22', '23'].flatMap(origin => ['any', 'starter', 'common', 'uncommon', 'rare', 'special'].flatMap(rarity =>
    [false, true].flatMap(upgraded => ['name', 'copies', 'energy'].map(sort => ({ zone: 'drawPile', primary, origin, rarity, upgraded, sort }))))));
