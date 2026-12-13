import test from 'node:test';
import assert from 'node:assert/strict';
import { arcTower, createArc, quoteArc, stepArc } from '../../src/engine/arc-run.js';
import { endTowerTurn, playTowerCard } from '../../src/engine/tower-combat.js';
import { deepFreeze } from '../../src/engine/types.js';
import { STATUS_CARDS } from '../../src/worlds/affliction-cards.js';
import { MAX_ERA_INPUTS } from '../../src/worlds/era-rules.js';
import { TOWER_CURSES } from '../../src/worlds/tower-keywords.js';
import { endGuardCopy, endRisk, needsEndGuard } from '../../src/ui/tower-view.js';
import { endRisk as forecastRisk } from '../../src/ui/story-forecast.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';

const initial = createArc(campaignCase('quick').init);
const scene = state => arcTower(state).activeLeg.scene;
const quick = () => structuredClone(scene(initial));
const guard = (fight, options) => needsEndGuard({ fight, enabled: true, ...options });

function exact(fight, expectedLoss) {
  deepFreeze(fight);
  const before = JSON.stringify(fight);
  const rng = JSON.stringify(fight.combat.rng);
  const risk = endRisk({ fight });
  assert.equal(JSON.stringify(fight.combat.rng), rng);
  assert.equal(JSON.stringify(fight), before);
  // Compare at the combat boundary, before any camp first aid or settlement.
  const after = endTowerTurn(fight);
  const loss = Math.max(0, fight.combat.player.hp - after.combat.player.hp);
  if (expectedLoss != null) assert.equal(loss, expectedLoss);
  const { blocked, remainingBlock } = risk;
  for (const n of [blocked, remainingBlock]) assert.ok(n === null || Number.isSafeInteger(n) && n >= 0);
  assert.deepEqual(risk, { kind: 'exact', hpLoss: loss, min: loss, max: loss,
    blocked, remainingBlock, reason: null });
  return { risk, after };
}

function unknown(args, reason) {
  const risk = endRisk(args);
  assert.deepEqual(risk, { kind: 'unknown', hpLoss: null, min: null, max: null,
    blocked: null, remainingBlock: null, reason });
  return risk;
}

function copy(fight, risk, zh, en) {
  for (const locale of ['zh', 'zh-CN', 'en']) {
    const title = locale === 'en' ? 'End anyway' : '仍要结束';
    const detail = locale === 'en' ? en : zh;
    assert.deepEqual(endGuardCopy(risk, locale, fight), {
      text: title + '\n' + detail, ariaLabel: title + ' · ' + detail,
    });
  }
}

test('quick opening 80 → 72 and Defend for 5 → 77, with observed block', () => {
  assert.equal(endRisk, forecastRisk);
  const fight = quick();
  assert.equal(fight.combat.player.hp, 80);
  const { risk, after } = exact(fight, 8);
  assert.equal(after.combat.player.hp, 72);
  copy(fight, risk, '将受 8', 'Take 8');
  const { command } = quoteArc(initial, { type: 'PLAY_CARD', cardInstanceId: 'card-9', targetId: null });
  const defended = scene(stepArc(initial, command).state);
  assert.equal(defended.combat.player.block, 5);
  const defense = exact(defended, 3);
  assert.equal(defense.after.combat.player.hp, 77);
  assert.equal(defense.risk.blocked, 5);
  assert.equal(defense.risk.remainingBlock, 0);
  assert.equal(guard(defended), false);
  assert.equal(guard(defended, { selectedId: 'card-11' }), true);
  assert.equal(guard(defended, { aimed: true }), true);
});

test('full block, lethal overkill, stun and multiple attackers', () => {
  const safe = quick();
  safe.combat.player.block = 12;
  copy(safe, exact(safe, 0).risk, '不失血', 'No HP loss');
  const lethal = quick();
  lethal.combat.player.hp = 4;
  const { risk, after } = exact(lethal, 4);
  assert.equal(after.combat.phase, 'defeat');
  copy(lethal, risk, '将倒下', 'Lethal');
  const stunned = quick();
  stunned.sidecar.stunTarget = stunned.combat.enemies[0].id;
  exact(stunned, 0);
  const pair = quick();
  pair.combat.enemies.push({ ...structuredClone(pair.combat.enemies[0]), id: 'enemy-2' });
  exact(pair, 16);
});

test('hand burn, player turn-start poison and poison before enemy Morning Rite', () => {
  const burn = quick();
  burn.combat.cards.push(STATUS_CARDS.find(card => card.id === 'cinder-burn'));
  burn.combat.hand.push({ id: 'burn', cardId: 'cinder-burn', upgraded: false });
  exact(burn, 10);
  const poisoned = quick();
  poisoned.combat.player.statuses.poison = 3;
  exact(poisoned, 11);
  const rite = quick();
  rite.combat.enemies[0].statuses['morning-rite'] = 2;
  exact(structuredClone(rite), 10);
  rite.combat.enemies[0].statuses.poison = rite.combat.enemies[0].hp;
  assert.equal(exact(rite, 0).after.combat.phase, 'victory');
});

test('concealed Overheat changes real energy across permutations but never risk or copy', () => {
  const a = quick();
  a.combat.cards.push(TOWER_CURSES.find(card => card.id === 'overheat'));
  a.combat.drawPile.push({ id: 'hidden', cardId: 'overheat', upgraded: false });
  const b = structuredClone(a);
  b.combat.drawPile.reverse();
  const first = exact(a, 8), second = exact(b, 8);
  assert.notEqual(first.after.combat.player.energy, second.after.combat.player.energy);
  assert.deepEqual(first.risk, second.risk);
  for (const locale of ['zh', 'en']) {
    assert.deepEqual(endGuardCopy(first.risk, locale, a), endGuardCopy(second.risk, locale, b));
  }
});

test('invalid fights, HP and phases disable protection and cannot forecast', () => {
  const badPhase = quick();
  badPhase.combat.phase = 'victory';
  const badInputs = quick();
  delete badInputs.inputs;
  for (const fight of [null, {}, badPhase, badInputs, ...[0, -1, NaN, Infinity, 81, '80'].map(hp => {
    const invalid = quick();
    invalid.combat.player.hp = hp;
    return invalid;
  })]) {
    assert.equal(guard(fight, { aimed: true }), false);
    unknown({ fight }, 'not-player');
  }
});

test('unsupported candidates short circuit, hooks and forced exits fail closed', () => {
  const fight = quick();
  let calls = 0;
  const hooks = { initEndPreview() { calls++; throw Error('private trace'); } };
  for (const candidate of [false, 0, '', { id: 'card-11' }]) {
    unknown({ fight, hooks, candidate }, 'candidate-unsupported');
  }
  assert.equal(calls, 0);
  copy(fight, unknown({ fight, hooks }, 'unavailable'), '受伤不定', 'Risk varies');
  assert.equal(calls, 1);
  unknown({ fight, hooks: { unsupported() {} } }, 'uncertain');
  fight.inputs = Array.from({ length: MAX_ERA_INPUTS - 1 }, () => ['end']);
  unknown({ fight }, 'limit');
});

test('only the current turn counts, including resolved energized and overload starts', () => {
  for (const [status, amount, energy] of [['energized', 1, 4], ['overload', 1, 2], ['overload', 3, 0]]) {
    const fight = quick();
    fight.combat.player.statuses[status] = amount;
    const { after } = exact(fight, 8);
    const next = { ...after, inputs: [['arc-guard'], ['play', 'card-9', null], ['end']] };
    assert.equal(next.combat.player.energy, energy);
    assert.equal(guard(next), energy > 0);
    assert.equal(guard(next, { selectedId: 'card-11' }), true);
    assert.equal(guard(next, { aimed: true }), true);
    assert.equal(guard(next, { enabled: false, aimed: true }), false);
  }
});

test('free play, refunded play and guard count even with energy remaining', () => {
  for (const cost of [0, 1]) {
    const fight = quick();
    const defend = fight.combat.cards.find(card => card.id === 'defend');
    defend.cost = cost;
    if (cost) defend.effects.push({ type: 'energy', amount: cost });
    const played = playTowerCard(fight, 'card-9', null);
    played.inputs.push(['play', 'card-9', null]);
    assert.equal(played.combat.player.energy, played.combat.player.maxEnergy);
    assert.equal(guard(played), false);
    assert.equal(guard(played, { aimed: true }), true);
  }
  const fight = quick();
  assert.equal(guard(fight), true);
  assert.equal(guard(fight, { enabled: false }), false);
  fight.inputs.push(['end'], ['arc-guard']);
  assert.equal(guard(fight), false);
  assert.equal(guard(fight, { selectedId: 'card-11' }), true);
});

test('both legacy routes match real combat HP before every combat command', () => {
  for (const job of ['warrior', 'rogue']) {
    const { init, commands } = campaignCase('legacy', { job, seed: '0' });
    let state = createArc(init);
    let checks = 0;
    for (const command of commands) {
      if (scene(state)?.kind === 'fight') {
        const fight = scene(state);
        exact(fight);
        if (command.type === 'END_TURN') assert.equal(guard(fight), false);
        checks++;
      }
      state = stepArc(state, command).state;
      if (command.op === 'guard') {
        assert.deepEqual(scene(state).inputs.at(-1), ['arc-guard']);
        assert.equal(guard(scene(state)), false);
      }
    }
    assert.equal(checks, job === 'warrior' ? 29 : 58);
  }
});
