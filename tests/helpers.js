import assert from 'node:assert/strict';
import { createWorldRegistry } from '../src/worlds/index.js';
import { floor20Base } from '../src/worlds/floor20-base.js';
import { floor21Kiln } from '../src/worlds/floor21-kiln.js';
import { dispatch, getActionCards } from '../src/engine/run.js';
import { previewCardPlay } from '../src/engine/effects.js';
import { startCombat } from '../src/engine/combat.js';
import { createRng } from '../src/engine/rng.js';

export const select = (state, nodeId) => dispatch(state, state.phase === 'base' ?
  { type: 'EMBARK', nodeId, heroId: state.heroId } : { type: 'SELECT_NODE', nodeId });
export const play = (state, cardInstanceId, targetId) => dispatch(state, { type: 'PLAY_CARD', cardInstanceId, targetId });
export const chooseBlessing = (state, blessingId) => dispatch(state, { type: 'CHOOSE_BLESSING', blessingId });
export const skip = state => dispatch(state, { type: 'SKIP_REWARD' });

export const attack = (amount, hits = 1) => ({ type: 'attack', amount, hits });
export const block = amount => ({ type: 'block', amount });
export const status = (status, amount, target = 'self') => ({ type: 'status', status, amount, target });
export const wait = { type: 'wait', name: 'Wait', effects: [] };
export const attacking = (amount, hits) => ({ type: 'attack', name: 'Attack', effects: [attack(amount, hits)] });
export const enemy = (overrides = {}) => ({ id: 'dummy', name: 'Dummy', maxHp: 50, intents: [wait], ...overrides });
export const skill = (id, effects, overrides = {}) => ({
  id, name: id, type: 'skill', rarity: 'common', cost: 0, targetMode: 'self', effects, ...overrides,
});
export const offensive = (id, effects, overrides = {}) =>
  skill(id, effects, { type: 'attack', targetMode: 'single-enemy', ...overrides });

export function fight(cards, options = {}) {
  const { deckIds = cards.map(card => card.id), enemies = [enemy()], summons, modifiers, seed = 'forge', player } = options;
  return startCombat({
    player: { hp: 75, maxHp: 75, maxEnergy: 3, drawPerTurn: 5, maxHandSize: 10, ...player },
    deck: deckIds.map((cardId, i) => ({ id: `card-${i + 1}`, cardId, upgraded: false })),
    cards, encounter: { enemies, summons }, modifiers, rng: createRng(seed).serialize(),
  });
}

export function nodeAt(state, row, type) {
  const node = state.graph.nodes.find(node => node.row === row && node.type === type &&
    getActionCards(state)[0]?.legalTargets.includes(node.id));
  assert.ok(node, `No reachable ${type} at row ${row}`);
  return node.id;
}

export function quickDungeon(original, { keepBoss = false } = {}) {
  const pack = structuredClone(original);
  const { normal, elite, boss } = pack.pools.enemies;
  for (const foe of [...normal, ...elite, ...(keepBoss ? [] : boss)].flatMap(encounter => encounter.enemies)) {
    foe.maxHp = 1;
    foe.intents = [structuredClone(wait)];
  }
  return pack;
}

export function quickPack(floor, edit = () => {}) {
  const pack = quickDungeon(floor21Kiln);
  if (floor !== 21) {
    pack.id = `floor${floor}-fixture`;
    pack.floor = floor;
    for (const card of [...pack.pools.cards, ...pack.pools.extraCards]) card.floor = floor;
    pack.topology.rows[4][0] = 'elite';
    for (const key of ['cards', 'extraCards', 'relics', 'blessings']) {
      for (const item of pack.pools[key]) item.id = `f${floor}-${item.id}`;
    }
    for (const blessing of pack.pools.blessings) {
      for (const effect of blessing.effects ?? []) if (effect.type === 'card') effect.cardId = `f${floor}-${effect.cardId}`;
    }
  }
  edit(pack);
  return pack;
}

export function fixtures(...packs) {
  return createWorldRegistry([floor20Base, ...packs]);
}

export function winQuickFight(state) {
  for (let steps = 0; state.phase === 'combat' && steps < 20; steps++) {
    const combat = state.combat;
    const target = combat.enemies.find(enemy => enemy.hp > 0);
    const card = combat.hand.find(({ id }) => {
      const preview = previewCardPlay(combat, id, target.id);
      return preview.playable && preview.targets.some(enemy => enemy.lethal);
    });
    state = card ? play(state, card.id, target.id) : dispatch(state, { type: 'END_TURN' });
  }
  assert.equal(state.phase, 'reward');
  return state;
}

// Bypass optional event choices while taking real engine transitions through a quick dungeon.
export function quickRouteToBoss(altar, blessingId) {
  let state = chooseBlessing(altar, blessingId);
  for (const row of [1, 2]) state = skip(winQuickFight(select(state, nodeAt(state, row, 'combat'))));
  state = dispatch(select(state, nodeAt(state, 3, 'shop')), { type: 'LEAVE_SHOP' });
  state = skip(winQuickFight(select(state, nodeAt(state, 4, 'combat'))));
  state = dispatch(select(state, nodeAt(state, 5, 'rest')), { type: 'REST' });
  return select(state, nodeAt(state, 6, 'boss'));
}
