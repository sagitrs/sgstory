import { createRun, dispatch } from '../../src/engine/run.js';
import { floor21Kiln } from '../../src/worlds/floor21-kiln.js';
import { floor22Marsh } from '../../src/worlds/floor22-marsh.js';
import { floor23Spire } from '../../src/worlds/floor23-spire.js';
import { chooseBlessing, fixtures, nodeAt, quickDungeon, quickRouteToBoss, select, skip, wait, winQuickFight } from '../helpers.js';

export const originals = [floor21Kiln, floor22Marsh, floor23Spire];
export const floorBlessings = ['warm-anvil', 'dew-crown', 'first-light'];
export const add = (state, cardId, upgraded = false) => {
  const card = { id: `card-${state.nextCardId++}`, cardId, upgraded };
  state.deck.push(card);
  return card;
};

export function altarAt(floor, edit = () => {}) {
  const packs = originals.map(quick => quickDungeon(quick));
  edit(packs[floor - 21]);
  let altar = select(createRun({ seed: 'outcome-feedback', registry: fixtures(...packs) }), 'portal-f21');
  while (altar.floor < floor) altar = skip(winQuickFight(quickRouteToBoss(altar, floorBlessings[altar.floor - 21])));
  return altar;
}

export function eventAt(floor, eventId, edit = () => {}) {
  const altar = altarAt(floor, pack => { (pack.topology.slots ??= {}).event = [eventId]; edit(pack); });
  const map = chooseBlessing(altar, floorBlessings[floor - 21]);
  const mid = skip(winQuickFight(select(map, nodeAt(map, 1, 'combat'))));
  return select(mid, nodeAt(mid, 2, 'event'));
}

export function denseOutcomeCombat() {
  const altar = altarAt(21, pack => {
    const encounter = pack.pools.enemies.normal[0];
    const warden = pack.pools.enemies.elite[0].enemies[0];
    warden.maxHp = 54;
    warden.intents = [structuredClone(floor21Kiln.pools.enemies.elite[0].enemies[0].intents[1]), wait];
    encounter.enemies = [warden, ...pack.pools.enemies.normal[1].enemies];
    encounter.enemies.slice(1).forEach(foe => { foe.maxHp = 30; });
    pack.topology.slots.combat = [encounter.id];
  });
  const map = chooseBlessing(altar, 'stoked-hearth');
  map.player.drawPerTurn = 10;
  const curse = add(map, 'greed-debt');
  const extra = ['slag-bomb', 'brass-brace', 'bellows-stance', 'sundering-arc', 'breaching-blow', 'shield-wall'].map(id => add(map, id));
  const state = select(map, nodeAt(map, 1, 'combat'));
  const temp = [1, 2].map(n => ({ id: `temp-${n}`, cardId: 'cinder-burn', upgraded: false }));
  const hand = [...temp, curse, ...extra, map.deck[0]];
  Object.assign(state.combat, { hand, nextTempId: 3, drawPile: [], discardPile: map.deck.filter(card => !hand.includes(card)) });
  return state;
}

export function outcomeFixtures() {
  const upgrade = eventAt(21, 'borrowed-mold');
  const defeat = { ...upgrade, player: { ...upgrade.player, hp: 4 } };
  const compound = eventAt(21, 'borrowed-mold', pack => {
    const choice = pack.pools.events[0].choices.find(choice => choice.id === 'take-the-shackle');
    // Stress the one-sheet layout with signed HP and Gold alongside the real two grants.
    choice.effects.unshift({ type: 'lose-hp', amount: 3 }, { type: 'gold', amount: 12 });
  });
  compound.relics.push(...compound.registry.find(pack => pack.floor === 21).pools.relics.map(def => def.id));
  const remove = eventAt(23, 'memory-ledger');
  remove.deck.forEach(card => { card.upgraded = true; });
  const boss = winQuickFight(quickRouteToBoss(altarAt(21), 'warm-anvil'));
  boss.player.hp = 30;
  const treasure = select(dispatch(eventAt(21, 'ash-toll'), { type: 'CHOOSE_EVENT', choiceId: 'walk-on' }), 'f21-r3-n2');
  return { upgrade, defeat, compound, remove, boss, treasure, dense: denseOutcomeCombat() };
}
