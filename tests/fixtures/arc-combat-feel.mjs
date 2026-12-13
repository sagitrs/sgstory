import assert from 'node:assert/strict';
import * as api from '../../src/engine/arc-run.js';
import { getEnemyIntent } from '../../src/engine/effects.js';
import { createRng } from '../../src/engine/rng.js';
import { startTowerCombat, playTowerCard, endTowerTurn } from '../../src/engine/tower-combat.js';
import { ACT3_FLOORS, ACT3_LOCAL_CARDS } from '../../src/worlds/tower-act3.js';
import { createArcStore } from '../../src/ui/arc-storage.js';
import { campaignCase } from './arc-campaigns.js';
import { key, project, rootOf, unpack } from './arc-journeys.mjs';

export const combat = state => api.arcTower(state).activeLeg.scene.combat;
export const replay = bytes => project(api, bytes).state;
export const play = (cardInstanceId, targetId = 'enemy-1') => ({ type: 'PLAY_CARD', cardInstanceId, targetId });
export const finish = { type: 'END_TURN' };
export function advance(state, intent) {
  const { command, reasonKey } = api.quoteArc(state, intent);
  assert.ok(command, reasonKey);
  return api.stepArc(state, command).state;
}

const floors = {
  W0: [0, 0, ['valve-keeper', 33]], R0: [0, 0, ['valve-keeper', 33]],
  A24: [243, 310, ['root-patrol', 17], ['wake-courier', 16]],
  A27: [411, 550, ['stitch-watch', 28]], A28: [483, 647, ['horn-vigil', 35]],
  A29: [541, 715, ['horn-vigil', 38]],
};
// Other checkpoints on the same numeric seed path. These include a first-hit
// kill, a reward screen, a dead second enemy, an AoE and a six-card hand.
const checkpoints = { lethal: 7, reward: 8, one: 17, all: 164, pages: 419, explicit: 171, combo: 24 };
const cache = new Map();
export function fixture(name, job = name === 'R0' ? 'rogue' : 'warrior') {
  const id = name + '/' + job;
  if (!cache.has(id)) cache.set(id, build(name, job));
  return cache.get(id);
}

// Trade a purchased Dwarven relic for the Cipher Box. Use real quotes for
// every changed decision and keep the authored door and combat commands.
function jamRoute() {
  const { init, commands } = campaignCase('f24', { seed: 4 });
  let s = api.createArc(init);
  const route = structuredClone(commands.slice(0, checkpoints.explicit));
  for (let i = 0; i < route.length; ++i) {
    const c = route[i];
    if (c.entityId === 'tower:23') c.selection.loadout.principal = 150;
    let intent;
    if (i === 153) intent = api.arcPublic(s).choices.find(x => x.key === 'buy/relic-b/-').intent;
    if (i === 167) intent = { type: 'VERB', verbId: 'take-box', entityId: 'daughter', selection: { give: 'emberspoon' } };
    if (i >= 169) intent = finish;
    if (intent) route[i] = api.quoteArc(s, intent).command;
    s = api.stepArc(s, route[i]).state;
  }
  assert.equal(combat(s).hand.find(c => c.id === 'card-26').cardId, 'frequency-jam');
  advance(s, play('card-26'));
  return { init, commands: route };
}

async function build(name, job) {
  const checkpoint = checkpoints[name];
  const route = checkpoint != null ? 'f29' : name.startsWith('A') ? 'f' + name.slice(1) : 'quick';
  const { init, commands } = name === 'explicit' ? jamRoute() : campaignCase(route, { job, seed: 0 });
  const data = new Map();
  let meta;
  const store = createArcStore({ getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }, api,
    { exclusive: operation => operation(meta, next => { meta = next; }) });
  const session = await store.open({ raw: null, generation: null });
  assert.equal((await session.start(init, { replace: false })).status, 'saved');
  let state = api.createArc(init);
  for (const command of commands.slice(0, checkpoint)) {
    state = api.stepArc(state, command).state;
    assert.equal((await session.commit(command)).status, 'saved');
  }
  const root = data.get(key);
  data.delete(key);
  const bytes = { root, parts: [...data] };
  assert.deepEqual(replay(bytes), state);
  assert.equal(rootOf(bytes).revision, checkpoint ?? floors[name][Number(job === 'rogue')]);
  assert.deepEqual(unpack(bytes).map(e => e.command), commands.slice(0, checkpoint));
  if (checkpoint == null) verify(name, job, state);
  return bytes;
}

function verify(name, job, state) {
  const hp = job === 'warrior' ? 80 : 70;
  const c = combat(state);
  assert.equal(c.player.hp, hp);
  assert.deepEqual(c.enemies.map(e => [e.definition.id, e.hp]), floors[name].slice(2));
  const first = advance(state, finish), second = advance(first, finish);
  const a = combat(first), b = combat(second);
  if (name.endsWith('0')) {
    assert.equal(getEnemyIntent(c.enemies[0]).effects[0].amount, 8);
    const cards = Object.fromEntries(c.hand.map(x => [x.id, x.cardId]));
    if (name === 'W0') {
      assert.deepEqual([cards['card-11'], cards['card-9']], ['twin-cut', 'defend']);
      assert.equal(combat(advance(state, play('card-11'))).enemies[0].hp, 25);
    } else assert.equal(cards['card-12'], 'smoke-step');
    const defended = advance(state, name === 'W0' ? play('card-9', 'player') : play('card-12'));
    assert.equal(combat(defended).player.block, name === 'W0' ? 5 : 7);
    assert.equal(combat(advance(defended, finish)).player.hp, name === 'W0' ? 77 : 70);
  } else if (name === 'A24') {
    assert.deepEqual([a.player.hp, b.player.hp, b.player.energy], [hp - 5, hp - 12, 4]);
  } else if (name === 'A27') {
    assert.deepEqual(a.enemies[0].statuses, { 'morning-rite': 1 });
    assert.deepEqual([a.player.hp, b.player.hp, b.enemies[0].statuses.strength], [hp, hp - 9, 1]);
  } else if (name === 'A28') {
    assert.deepEqual([a.player.hp, a.enemies[0].block], [hp, 4]);
  } else {
    assert.ok(a.discardPile.some(x => x.id === 'temp-1' && x.cardId === 'doubt'));
    assert.deepEqual(getEnemyIntent(a.enemies[0]).effects, [{ type: 'attack', amount: 5, hits: 2 }]);
    assert.deepEqual([a.player.hp, b.player.hp], [hp, hp - 10]);
    const drawn = job === 'rogue' ? second : advance(second, finish);
    assert.ok(combat(drawn).hand.some(x => x.id === 'temp-1'));
    assert.equal(combat(advance(drawn, finish)).player.statuses.weak, 1);
  }
}

// Independent rule witnesses for branches outside the campaign prefixes.
// Neither fight is serialized or installed in a browser.
export function ruleWitnesses() {
  function start(heroId, cards, floor, encounter, curseImmunity = 0) {
    const hp = heroId === 'rogue' ? 70 : 80;
    const deck = cards.map((cardId, i) => ({ id: 'c' + i, cardId, upgraded: cardId === 'deadly-flask' }));
    return startTowerCombat({ heroId, hp, maxHP: hp, items: [], deck }, { world: 'act3', r: 1 },
      ACT3_FLOORS[floor].fights.normal[encounter], { visit: 'witness', startRng: createRng(0),
        cards: ACT3_LOCAL_CARDS, curseImmunity });
  }
  for (const job of ['warrior', 'rogue']) {
    const immune = endTowerTurn(start(job, ['defend'], 2, 1, 1));
    assert.deepEqual(immune.tower.activeCurseIds, []);
    assert.equal(immune.tower.curseImmunity, 0);
    assert.ok(!immune.combat.discardPile.some(c => c.cardId === 'doubt'));
  }
  for (const lethal of [false, true]) {
    let f = start('rogue', ['strike', 'strike', 'strike', 'strike', lethal ? 'deadly-flask' : 'viper-strike'], 0, 0);
    if (lethal) for (const id of ['c0', 'c1', 'c2']) f = playTowerCard(f, id, 'enemy-1');
    f = endTowerTurn(f);
    if (lethal) f = playTowerCard(f, 'c3', 'enemy-1');
    f = playTowerCard(f, 'c4', 'enemy-1');
    const enemy = f.combat.enemies[0];
    assert.equal(enemy.statuses['morning-rite'], 1);
    assert.equal(enemy.statuses.poison, lethal ? 5 : 1);
    const result = endTowerTurn(f).combat;
    assert.deepEqual([result.enemies[0].hp, result.enemies[0].statuses.strength, result.player.hp],
      lethal ? [0, undefined, 70] : [21, 1, 61]);
  }
}
