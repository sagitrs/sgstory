import test from 'node:test';
import assert from 'node:assert/strict';
import { arcTower, createArc, quoteArc, stepArc } from '../../src/engine/arc-run.js';
import { endTowerTurn, inspectTowerPlay, playTowerCard } from '../../src/engine/tower-combat.js';
import { deepFreeze } from '../../src/engine/types.js';
import { STATUS_CARDS } from '../../src/worlds/affliction-cards.js';
import { TOWER_CURSES, TOWER_RELICS } from '../../src/worlds/tower-keywords.js';
import { MAX_ERA_INPUTS } from '../../src/worlds/era-rules.js';
import { endRisk, storyForecast } from '../../src/ui/story-forecast.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';

const jobs = ['warrior', 'rogue'];
const candidate = (cardInstanceId, targetId = 'enemy-1') => ({ cardInstanceId, targetId });
const twin = candidate('card-11');
const defend = candidate('card-9', 'player');
const end = { type: 'END_TURN' };
const scene = tower => tower.activeLeg.scene;
const combat = tower => scene(tower).combat;
const quick = () => structuredClone(arcTower(at('quick')));
const forecast = (tower, candidate) => storyForecast({ tower, candidate });
function at(name, job) {
  const { init, commands } = campaignCase(name, { job });
  return commands.reduce((s, command) => stepArc(s, command).state, createArc(init));
}
function step(state, intent, record) {
  const { command, reasonKey } = quoteArc(state, intent);
  assert.ok(command, reasonKey);
  return stepArc(state, command, record).state;
}
function exact(risk, hpLoss, blocked = null, remainingBlock = null) {
  assert.deepEqual(risk, { kind: 'exact', hpLoss, min: hpLoss, max: hpLoss, blocked, remainingBlock, reason: null });
}
function unknown(risk, reason) {
  assert.deepEqual(risk, { kind: 'unknown', hpLoss: null, min: null, max: null, blocked: null, remainingBlock: null, reason });
}

test('W0 and R0 share immutable risk and ordered evidence across both entry points', () => {
  const tower = arcTower(at('quick'));
  const fight = scene(tower);
  const before = JSON.stringify(tower);
  const cut = forecast(tower, twin);
  exact(cut.now, 8, 0, 0);
  exact(cut.proposed, 8, 0, 0);
  assert.equal(cut.exactPath, true);
  assert.deepEqual(cut.play.contacts, [33, 29].map((hp0, ordinal) => ({
    ordinal, sourceId: 'player', targetId: 'enemy-1', raw: 4, hp0, hp1: hp0 - 4,
    b0: 0, b1: 0, blocked: 0, hpLoss: 4, kind: 'attack',
  })));
  assert.equal(cut.now, endRisk({ fight }));
  assert.equal(cut.proposed, endRisk({ fight, candidate: { tower, ...twin } }));
  assert.equal(cut.play, forecast(tower, twin).play);
  assert.throws(() => { cut.play.contacts[0].hp1 = 1; });
  assert.doesNotMatch(JSON.stringify(cut), /drawPile|rng|working|combatItems|origin/);
  const guard = forecast(tower, defend);
  exact(guard.proposed, 3, 5, 0);
  assert.equal(guard.end.hpAfter, 77);
  assert.equal(guard.now, cut.now);
  assert.equal(JSON.stringify(tower), before);

  const smoke = forecast(arcTower(at('quick', 'rogue')), candidate('card-12'));
  exact(smoke.now, 8, 0, 0);
  exact(smoke.proposed, 0, 6, 1);
  assert.equal(smoke.end.contacts[0].raw, 6);
  assert.equal(smoke.end.facts.blockAfter, 0);
  assert.equal(smoke.exactPath, true);
});

for (const [index, job] of jobs.entries()) test(job + ' A24/27/28/29 public actions and turn boundaries', () => {
  const hp = index ? 70 : 80;
  function opening(name, revisions) {
    const s = at(name, job);
    assert.equal(s.revision, revisions[index]);
    return s;
  }
  function check(s, loss, record) {
    const result = forecast(arcTower(s));
    assert.equal(result.now.kind, 'exact');
    assert.equal(result.now.hpLoss, loss);
    assert.equal(result.exactPath, true);
    const next = step(s, end, record);
    assert.equal(result.end.hpAfter, combat(arcTower(next)).player.hp);
    return [next, result.end];
  }

  const [a24, first] = check(opening('f24', [243, 310]), 5);
  assert.deepEqual(first.contacts.map(c => [c.kind, c.hp0, c.b1]), [['block', 17, 3], ['attack', hp, 0]]);
  const [charged, second] = check(a24, 7);
  assert.deepEqual(second.facts.energy, { base: 3, energized: 1, overload: 0, budget: 4 });
  assert.equal(combat(arcTower(charged)).player.energy, 4);

  const [a27, rite] = check(opening('f27', [411, 550]), 0);
  assert.equal(rite.facts.enemies[0].rite, 1);
  assert.equal(rite.facts.enemies[0].strength, 0);
  const [, attack] = check(a27, 9);
  assert.equal(attack.hpAfter, hp - 9);
  assert.equal(attack.facts.enemies[0].strength, 1);
  const tower = structuredClone(arcTower(a27));
  const enemy = combat(tower).enemies[0];
  for (const poison of [1, enemy.hp]) {
    enemy.statuses.poison = poison;
    const result = forecast(tower);
    const live = endTowerTurn(scene(tower)).combat;
    const survives = poison === 1;
    assert.equal(live.enemies[0].statuses.strength ?? 0, +survives);
    assert.equal(result.end.outcome, survives ? 'player' : 'victory');
    assert.equal(result.end.contacts.filter(c => c.kind === 'attack').length, +survives);
    assert.equal(result.now.hpLoss, survives ? 9 : 0);
    assert.equal(result.end.contacts[0]?.kind, 'poison');
  }

  const [, guard] = check(opening('f28', [483, 647]), 0);
  assert.deepEqual(guard.contacts.map(c => [c.kind, c.targetId, c.hp0, c.b1]), [['block', 'enemy-1', 35, 4]]);
  const events = [];
  const [a29, inject] = check(opening('f29', [541, 715]), 0, e => events.push(e));
  assert.deepEqual(inject.contacts, []);
  assert.deepEqual(events.find(e => e.operation === 'inject'), { operation: 'inject',
    source: { kind: 'enemy', id: 'horn-vigil', enemyInstanceId: 'enemy-1' }, pile: 'discardPile',
    cardId: 'doubt', cardInstanceId: 'temp-1', upgraded: false });
  const [, bell] = check(a29, 10);
  assert.deepEqual(bell.contacts.map(c => [c.raw, c.hp0, c.hp1]), [[5, hp, hp - 5], [5, hp - 5, hp - 10]]);
});

test('absorption uses enemy actions, including fully blocked hits, retain, stun and inter-hit relics', () => {
  const tower = quick();
  const { player, enemies, modifiers } = combat(tower);
  for (const block of [0, 5, 7, 8, 12]) {
    player.block = block;
    exact(forecast(tower).now, Math.max(0, 8 - block), Math.min(8, block), Math.max(0, block - 8));
  }
  player.retainBlock = true;
  assert.equal(forecast(tower).end.facts.blockAfter, 4);
  scene(tower).sidecar.stunTarget = enemies[0].id;
  exact(forecast(tower).now, 0);
  scene(tower).sidecar.stunTarget = null;
  player.block = 0;
  modifiers.push(TOWER_RELICS.find(m => m.id === 'cork-bracer'));
  enemies[0].definition.intents[0].effects = [{ type: 'attack', amount: 5, hits: 2 }];
  const double = forecast(tower);
  exact(double.now, 6, 4, 0);
  assert.deepEqual(double.end.contacts.map(c => c.b0), [0, 4]);
  player.statuses.thorns = enemies[0].hp;
  const stopped = forecast(tower);
  exact(stopped.now, 5, 0, null);
  assert.deepEqual(stopped.end.contacts.map(c => c.kind), ['attack', 'thorns']);
});

test('pre-draw caps and next-turn relic block stay separate from enemy absorption', () => {
  const tower = quick();
  const { player, modifiers } = combat(tower);
  modifiers.push(TOWER_RELICS.find(m => m.id === 'twin-chamber-pod'));
  player.statuses.energized = 5;
  player.statuses.overload = 1;
  player.block = 10;
  const result = forecast(tower);
  exact(result.now, 0, 8, 2);
  assert.equal(result.end.facts.blockAfter, 4);
  assert.equal(result.end.facts.offsetBlock, 4);
  assert.deepEqual(result.end.facts.energy, { base: 3, energized: 5, overload: 1, budget: 6 });
  player.hp = 2;
  player.statuses.poison = 3;
  const lethal = forecast(tower);
  exact(lethal.now, 2, 8, null);
  assert.equal(lethal.end.contacts.at(-1).kind, 'poison');
  assert.equal(lethal.end.facts.energy, null);
  assert.equal(lethal.end.outcome, 'defeat');
});

test('visible burn and uncertain end effects retain the verified play segment', () => {
  const tower = quick();
  const { cards, hand, enemies } = combat(tower);
  cards.push(STATUS_CARDS.find(c => c.id === 'cinder-burn'));
  hand.push({ id: 'burn', cardId: 'cinder-burn' });
  const result = forecast(tower, twin);
  exact(result.proposed, 10, 0, 0);
  assert.equal(result.end.contacts[0].hp0, 78);
  assert.equal(result.exactPath, false);
  enemies[0].definition.intents[0].effects.push({ type: 'random' });
  const uncertain = forecast(tower, twin);
  unknown(uncertain.proposed, 'hidden-effect');
  assert.deepEqual(uncertain.play, result.play);
  assert.equal(uncertain.end, null);
});

test('terminal plays, recoil, blood, pain, self costs and healing share the pre-play HP baseline', () => {
  const tower = quick();
  const { player, enemies, cards, hand } = combat(tower);
  enemies[0].hp = 3;
  const won = forecast(tower, twin);
  exact(won.proposed, 0);
  assert.equal(won.play.outcome, 'victory');
  assert.equal(won.play.contacts.length, 1);
  assert.equal(won.play.contacts[0].hpLoss, 3);
  assert.equal(won.end, null);
  enemies[0].hp = 33;
  enemies[0].statuses.thorns = 4;
  player.hp = 3;
  const lost = forecast(tower, twin);
  exact(lost.proposed, 3);
  assert.equal(lost.end, null);
  assert.equal(lost.notes.at(-1).key, 'lethal');
  assert.deepEqual(lost.play.contacts.map(c => c.kind), ['attack', 'thorns']);
  player.statuses['blood-cost'] = 1;
  const card = cards.find(c => c.id === 'defend');
  card.selfHpCost = 2;
  card.effects.push({ type: 'heal', amount: 1 });
  cards.push(TOWER_CURSES.find(c => c.id === 'pain'));
  hand.push({ id: 'pain', cardId: 'pain' });
  assert.ok(forecast(tower, defend).notes.some(n => n.key === 'lethal-cost'));
  player.hp = 40;
  player.statuses.poison = 2;
  const mixed = forecast(tower, defend);
  assert.deepEqual(mixed.notes[0], { key: 'hp-payment', params: { bloodHp: 3, selfHp: 2, painHp: 1, paid: 6 } });
  exact(mixed.proposed, 10, 5, 0);
  assert.equal(mixed.play.contacts[0].kind, 'cost');
  assert.equal(mixed.end.contacts.at(-1).kind, 'poison');
  assert.equal(mixed.end.hpAfter, endTowerTurn(playTowerCard(scene(tower), 'card-9', 'player')).combat.player.hp);
});

test('concealed draws preserve play evidence without promising end effects or exposing overheat', () => {
  const tower = quick();
  const { player, cards, drawPile } = combat(tower);
  player.statuses.overload = 1;
  cards.push(STATUS_CARDS.find(c => c.id === 'cinder-burn'), TOWER_CURSES.find(c => c.id === 'overheat'));
  cards.find(c => c.id === 'twin-cut').effects.push({ type: 'draw', amount: 1 });
  drawPile.unshift({ id: 'burn', cardId: 'cinder-burn' }, { id: 'hot', cardId: 'overheat' });
  const reversed = structuredClone(tower);
  combat(reversed).drawPile.reverse();
  const outputs = [tower, reversed].map(t => {
    deepFreeze(t);
    const before = JSON.stringify(t);
    const result = forecast(t, twin);
    unknown(result.proposed, 'hidden-effect');
    assert.equal(result.play.contacts.length, 2);
    assert.equal(result.end, null);
    assert.equal(result.exactPath, false);
    const current = forecast(t);
    exact(current.now, 8, 0, 0);
    assert.deepEqual(current.end.facts.energy, { base: 3, energized: 0, overload: 1, budget: 2 });
    assert.equal(JSON.stringify(t), before);
    return [current, result];
  });
  assert.deepEqual(...outputs);
  const actual = t => endTowerTurn(scene(t)).combat.player.energy;
  assert.notEqual(actual(tower), actual(reversed));
  const hp = t => endTowerTurn(playTowerCard(scene(t), 'card-11', 'enemy-1')).combat.player.hp;
  assert.notEqual(hp(tower), hp(reversed));
});

test('real escort guard and ready then spent refit use the bound host', () => {
  const fight = step(at('shop'), { type: 'VERB', verbId: 'pass', entityId: null });
  const guarded = step(fight, { type: 'ARC', op: 'guard' });
  const before = combat(arcTower(fight)).player;
  const tower = arcTower(guarded);
  assert.equal(combat(tower).player.energy, before.energy - 1);
  assert.equal(combat(tower).player.block, before.block + 4);
  assert.equal(forecast(tower).end.hpAfter, combat(arcTower(step(guarded, end))).player.hp);

  const ready = step(step(at('refit'), { type: 'ARC', op: 'refit', id: 'card-11' }), end);
  const mismatch = forecast(arcTower(ready), twin);
  unknown(mismatch.proposed, 'hook-mismatch');
  assert.equal(mismatch.end, null);
  assert.deepEqual(mismatch.notes[0], { key: 'refit', params: { amount: 3 } });
  const spent = step(ready, { type: 'PLAY_CARD', ...twin });
  assert.equal(scene(arcTower(spent)).tower.refitUsed, true);
  const again = step(step(spent, end), end);
  const result = forecast(arcTower(again), twin);
  assert.equal(result.proposed.kind, 'exact');
  assert.equal(result.play.facts.blockGain, 0);
});

test('host identity, phase, targets, affordability, unsafe hooks, random effects and command limits', () => {
  const tower = quick();
  const fight = scene(tower);
  unknown(endRisk({ fight, candidate: twin }), 'candidate-unsupported');
  unknown(endRisk({ fight, candidate: { ...twin, tower: quick() } }), 'candidate-unsupported');
  unknown(endRisk({ fight, hooks: {} }), 'uncertain');
  unknown(endRisk({ fight, hooks: { initEndPreview() { throw Error(); } } }), 'unavailable');
  const { enemies, player, cards } = fight.combat;
  enemies.push({ ...structuredClone(enemies[0]), id: 'enemy-2' });
  unknown(forecast(tower, candidate('card-11', null)).proposed, 'target-required');
  unknown(forecast(tower, candidate('card-11', 'enemy-3')).proposed, 'unavailable');
  unknown(forecast(tower, candidate('card-9')).proposed, 'unavailable');
  assert.equal(forecast(tower, candidate('card-11', 'enemy-2')).play.contacts[0].targetId, 'enemy-2');
  const card = cards.find(c => c.id === 'twin-cut');
  card.targetMode = 'all-enemies';
  unknown(forecast(tower, twin).proposed, 'unavailable');
  assert.equal(forecast(tower, candidate('card-11', null)).play.contacts.length, 4);
  player.energy = 0;
  unknown(forecast(tower, defend).proposed, 'unavailable');
  player.energy = 3;
  card.effects.push({ type: 'random' });
  unknown(forecast(tower, candidate('card-11', null)).proposed, 'hidden-effect');
  fight.inputs = Array.from({ length: MAX_ERA_INPUTS - 2 }, () => ['end']);
  unknown(forecast(tower, defend).proposed, 'limit');
  exact(forecast(tower).now, 16, 0, 0);
  fight.inputs.push(['end']);
  unknown(forecast(tower).now, 'limit');
  fight.combat.phase = 'victory';
  unknown(endRisk({ fight }), 'not-player');
});

test('stepArc parity for both f29 journeys and first floors on numeric seeds 0..19', () => {
  const counts = { exact: 0, range: 0, unknown: 0, reasons: {} };
  function compare(risk, hp, after, label) {
    const leg = after.actor.activeLeg;
    const final = leg?.scene.kind === 'fight' ? leg.scene.combat.player.hp : leg?.hp ?? 0;
    const actual = Math.max(0, hp - final);
    counts[risk.kind]++;
    if (risk.kind === 'exact') assert.equal(risk.hpLoss, actual, label);
    else if (risk.kind === 'range') assert.ok(risk.min <= actual && actual <= risk.max, label);
    else counts.reasons[risk.reason] = (counts.reasons[risk.reason] ?? 0) + 1;
  }
  function sweep(job, name, seed) {
    const { init, commands } = campaignCase(name, { job, seed });
    let s = createArc(init);
    let checks = 0;
    for (const command of [...commands, null]) {
      const tower = arcTower(s);
      const fight = tower.activeLeg?.scene;
      const next = command && stepArc(s, command).state;
      if (fight?.kind === 'fight') {
        const label = [job, name, seed, s.revision].join('/');
        const hp = fight.combat.player.hp;
        compare(forecast(tower).now, hp, step(s, end), label);
        checks++;
        if (command?.type === 'PLAY_CARD') {
          const { cardInstanceId, targetId } = command;
          // The campaign policy uses the engine's implicit self target.
          const { targetMode } = inspectTowerPlay(fight, cardInstanceId, targetId, tower.activeLeg.combatItems);
          const result = forecast(tower, candidate(cardInstanceId, targetMode === 'self' ? 'player' : targetId));
          const ongoing = next.actor.activeLeg?.scene.kind === 'fight';
          if (ongoing && result.play) assert.equal(result.play.hpAfter, next.actor.activeLeg.scene.combat.player.hp, label);
          if (!ongoing) assert.equal(result.end, null, label);
          compare(result.proposed, hp, ongoing ? step(next, end) : next, label + '/play');
        }
      }
      s = next;
    }
    assert.ok(checks > 0);
  }
  for (const job of jobs) {
    sweep(job, 'f29', 0);
    for (let seed = 0; seed < 20; seed++) sweep(job, 'legacy', seed);
  }
  console.log('story forecast parity', JSON.stringify(counts));
  assert.ok(counts.exact > 1500);
  assert.deepEqual(Object.keys(counts.reasons), ['hidden-effect']);
});
