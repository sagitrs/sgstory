import { createRun, dispatch } from '../../src/engine/run.js';
import { deserializeState, serializeState } from '../../src/engine/serialize.js';
import { floor21Kiln } from '../../src/worlds/floor21-kiln.js';
import { chooseBlessing, fixtures, play, quickPack, select, skip, winQuickFight } from '../helpers.js';

const statuses = { dexterity: 1, ritual: 1, metallicize: 1, weak: 1, vulnerable: 1, strength: 2, frail: 1, poison: 1, thorns: 1 };
const embark = base => play(base, 'embark-warrior', 'portal-f21');
const add = (state, cardId, upgraded = false) => {
  const instance = { id: `card-${state.nextCardId++}`, cardId, upgraded };
  state.deck.push(instance);
  return instance;
};

function battle(dense) {
  const pack = structuredClone(floor21Kiln);
  const encounter = pack.pools.enemies.normal[0];
  encounter.enemies.push(...pack.pools.enemies.normal[1].enemies);
  encounter.enemies[0].intents[0].effects[0].hits = 3;
  const mixed = encounter.enemies[1].intents[0];
  mixed.type = 'mixed';
  mixed.effects.push({ type: 'block', amount: 7 });
  pack.topology.slots.combat = [encounter.id];
  const base = createRun({ seed: 'mobile-s12', registry: fixtures(pack) });
  const map = chooseBlessing(embark(base), 'kiln-tithe');
  const [strike, bottom, defend, defend2] = ['strike', 'strike', 'defend', 'defend'].map((id, i) =>
    map.deck.filter(card => card.cardId === id)[i % 2]);
  const curse = add(map, 'greed-debt');
  let hand = [strike, defend, curse, bottom, defend2];
  if (dense) hand = [add(map, 'slag-bomb'), defend, add(map, 'brass-brace', true), curse, strike, bottom,
    add(map, 'bellows-stance'), add(map, 'sundering-arc', true), add(map, 'breaching-blow', true), add(map, 'shield-wall', true)];
  const state = select(map, 'f21-r1-n0');
  Object.assign(state.combat, { hand, drawPile: state.deck.filter(card => !hand.some(item => item.id === card.id)) });
  if (dense) {
    state.player.hp = state.combat.player.hp = 3;
    state.combat.player.statuses = { ...statuses };
    state.combat.enemies.forEach((enemy, index) => {
      enemy.hp = 1;
      enemy.statuses = { ...statuses, thorns: index === 2 ? 8 : 1 };
    });
  }
  return { state, hand };
}

export function proportionsFixtures() {
  const pack = quickPack(21, pack => {
    const event = pack.pools.events.find(event => event.id === 'ash-toll');
    event.description = `${event.description} `.repeat(18).trim();
    pack.topology.slots.event = [event.id];
    pack.pools.enemies.normal.forEach((encounter, i) => {
      // Keep catalog intent names so the fixture uses real bilingual copy.
      encounter.enemies.forEach((foe, j) => { foe.intents = floor21Kiln.pools.enemies.normal[i].enemies[j].intents; });
    });
  });
  const base = createRun({ seed: 'mobile-s12', registry: fixtures(pack) });
  const blessing = embark(base);
  const map = chooseBlessing(blessing, 'kiln-tithe');
  const reward = winQuickFight(select(map, 'f21-r1-n0'));
  const event = select(skip(reward), 'f21-r2-n1');
  const mid = play(event, 'walk-on', 'event');
  mid.player.gold = 500;
  const curse = add(mid, 'iron-shackle');
  const shop = select(mid, 'f21-r3-n1');
  const elite = winQuickFight(select(mid, 'f21-r3-n0'));
  const treasure = select(mid, 'f21-r3-n2');
  const opened = play(treasure, 'open', 'chest');
  const nextEvent = select(play(shop, 'leave-shop', 'merchant'), 'f21-r4-n0');
  const rest = select(play(nextEvent, 'walk-on', 'event'), 'f21-r5-n0');
  const normal = battle(false);
  const worst = battle(true);
  const defeat = play(worst.state, worst.hand[0].id, null);
  defeat.seed = '0123456789abcdef'.repeat(4);
  const states = { base, blessing, map, reward, elite, event, shop, treasure, opened, rest, defeat,
    combat: normal.state, worst: worst.state };
  // Use the production save/restore path for every screen, including stress fixtures.
  for (const state of Object.values(states)) deserializeState(serializeState(state));
  return { states, normal: normal.hand, worst: worst.hand, curse };
}
