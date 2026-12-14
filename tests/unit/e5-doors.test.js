import assert from 'node:assert/strict';
import test from 'node:test';
import * as api from '../../src/engine/arc-run.js';
import { presentArc, readArcAction } from '../../src/ui/arc-presenter.js';
import { routeStrip, routeSummary } from '../../src/ui/arc-route-copy.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';

const paint = (state, options) => presentArc({ api, state, locale: 'en', ...options });
const play = (state, intent) => {
  const quote = api.quoteArc(state, intent);
  assert.ok(quote.command, quote.reasonKey);
  return api.stepArc(state, quote.command);
};
const door = state => play(state, api.arcPublic(state).choices[0].intent);
const deploy = pick => ({ type: 'ARC', op: 'deploy', pick });
const recall = { type: 'VERB', verbId: 'recall', entityId: null };

const { init, commands } = campaignCase('dig-choice', { job: 'warrior' });
let ore = api.createArc(init), fork;
for (const command of commands) {
  if (command.verbId === 'select-node' && command.entityId.includes(':6:')) fork = ore;
  ore = api.stepArc(ore, command).state;
}

// Replay supplies the real Public9 shape. Vary only the visible door projection
// so both columns and old versions are covered independently of the seed.
const base = api.arcPublic(fork);
const game = base.doors.find(d => d.type === 'minigame');
const ordinary = base.doors.find(d => d.type === 'event');
function doors(depth, col, gameId) {
  return { ...base, depth,
    doors: base.doors.map(({ id }, i) => ({ ...(i === col ? game : ordinary), id })),
    choices: base.choices.map((choice, i) => ({ ...choice,
      args: i === col ? { gameId } : { eventId: 'hidden-event' } })).reverse() };
}

for (const [floor, gameId, en, zh] of [
  [21, 'kiln-cup-duel/2', 'Pantheon Cup', '诸神酒桌'],
  [21, 'kiln-cup-duel/1', 'Classic Cup Passing · Legacy', '递杯旧玩法 · 旧版'],
  [22, 'dwarven-vein-dig/2', 'Dwarven Vein Dig · Saboteur Duel', '矮人掘金道 · 破坏者对抗版'],
  [22, 'dwarven-vein-dig/1', 'Dwarven Vein Dig · Legacy', '矮人掘金道 · 旧版'],
  [23, 'forge-overheat/1', 'Forge Overheat', '炉温淬火'],
]) {
  test('R6 public table and ordinary door in either column · ' + gameId, () => {
    const depth = 'tower:' + floor;
    for (const col of [0, 1]) for (const [locale, title] of [['en', en], ['zh-CN', zh]]) {
      const publicView = doors(depth, col, gameId);
      const screen = paint(fork, { publicView, locale });
      const names = [...screen.html.matchAll(/class="arc-stage-door-name">([^<]+)/g)].map(m => m[1]);
      assert.ok(names[col].startsWith(title), names[col]);
      assert.equal(names[1 - col], locale === 'en' ? 'Event' : '事件');
      assert.ok(screen.routeText.includes(title));
      assert.doesNotMatch(screen.html, /Mining|矿局|hidden-event|data-deployment-/);
      const id = publicView.doors[col].id;
      assert.equal(readArcAction(screen, 'door-' + id).key, 'select-node/' + id + '/-');
      const strip = routeStrip({ depth, row: 5, locale, rows: [{ row: 6, types: [gameId, 'event'] }] });
      assert.ok(strip.landmarks[0].startsWith(title));
    }
  });
}

test('F24–29 ordinary doors and route copy ignore table metadata', () => {
  const journey = campaignCase('letter3');
  let state = api.createArc(journey.init);
  const visited = [];
  for (const command of journey.commands) {
    if (command.verbId === 'select-node' && /^act[23]:f\d+:6:/.test(command.entityId)) {
      const view = api.arcPublic(state);
      const { depth } = view;
      visited.push(depth);
      for (const locale of ['en', 'zh-CN']) {
        const screen = paint(state, { locale });
        const choices = view.choices.map(c => ({ ...c, args: { ...c.args, gameId: 'kiln-cup-duel/2' } }));
        const other = paint(state, { publicView: { ...view, choices }, locale });
        assert.equal(other.html, screen.html);
        assert.equal(other.routeText, screen.routeText);
        assert.doesNotMatch(other.html, /Pantheon|诸神|data-deployment-|data-arc-door-minigame/);
        const route = { depth, row: 6, locale, rows: [{ row: 7, types: ['normal', 'elite'] }, { row: 8, types: ['rest'] }] };
        assert.equal(routeSummary({ ...route, gameId: 'forge-overheat/1' }),
          depth.replace('tower:', 'F') + ' R6/11 · ' + (locale === 'en' ? 'Fight/Elite → Rest' : '战/精 → 休'));
      }
    }
    state = api.stepArc(state, command).state;
  }
  assert.deepEqual(visited, [24, 25, 26, 27, 28, 29].map(f => 'tower:' + f));
});

test('only a current unspent F22 ore settlement offers deployment', () => {
  assert.equal(ore.revision, 111);
  const publicView = api.arcPublic(ore);
  for (const locale of ['en', 'zh-CN']) {
    const screen = paint(ore, { locale });
    assert.match(screen.html, locale === 'en' ? /Brace.*Initiative/s : /支架.*先手/s);
    assert.doesNotMatch(screen.html, /data-deployment-(badge|cue)/);
    for (const pick of ['block', 'energy']) {
      const action = readArcAction(screen, 'deploy-' + pick);
      assert.deepEqual(publicView.choices.find(c => c.key === action.key).intent, deploy(pick));
    }
  }
  const tower = api.arcTower(ore);
  const invalid = options => assert.doesNotMatch(paint(ore, { publicView, towerView: tower, ...options }).html,
    /data-deployment-|data-arc-stage="deploy"/);
  for (const patch of [{ notice: null }, { spent: [ore.meta.pending.key] }]) {
    const state = { ...ore, meta: { ...ore.meta, ...patch } };
    invalid({ state });
  }
  for (const patch of [{ outcome: 'forfeit' }, { outcome: 'collapse' }, { sourceNodeId: 'wrong' },
    { gameId: 'dwarven-vein-dig/1' }, { gameId: 'forge-overheat/1' }]) {
    const towerView = structuredClone(tower);
    const row = towerView.chronicleLedger.routes[towerView.activeLeg.routeKey].rows.at(-1);
    Object.assign(row.receipt[1], patch);
    invalid({ towerView });
  }
});

test('a deploy receipt can supply an absent badge but cannot revive a cleared deployment', () => {
  const { state, receipts } = play(ore, deploy('block'));
  const { deployment, ...meta } = state.meta;
  const options = { publicView: api.arcPublic(state), towerView: api.arcTower(state), receipts };
  const badge = /data-deployment-badge="true"/;
  assert.match(paint({ ...state, meta }, options).html, badge);
  assert.doesNotMatch(paint({ ...state, meta: { ...meta, deployment: null } }, options).html, badge);
});

function nextFight(state) {
  for (let i = 0; i < 60; i++) {
    const view = api.arcPublic(state);
    if (view.scene === 'fight' && view.row === 9) return state;
    const combat = state.actor.activeLeg.scene.combat;
    const intent = combat ? combat.hand.flatMap(({ id }) => [null, ...combat.enemies.map(e => e.id)]
      .map(targetId => ({ type: 'PLAY_CARD', cardInstanceId: id, targetId })))
      .find(action => api.quoteArc(state, action).allowed) ?? { type: 'END_TURN' } :
      view.choices.find(c => c.enabled && c.intent).intent;
    state = play(state, intent).state;
  }
  assert.fail('did not reach the second opening');
}

for (const pick of ['block', 'energy']) test(pick + ' arms, then lights once on the real opening', () => {
  const armed = play(ore, deploy(pick));
  const screen = paint(armed.state, { receipts: armed.receipts });
  assert.match(screen.html, /data-deployment-badge="true"/);
  assert.doesNotMatch(screen.html, /data-deployment-(choice|cue)/);
  const restored = paint(armed.state);
  assert.equal(restored.html, screen.html);
  const result = door(armed.state);
  const { state } = result;
  const fight = state.actor.activeLeg.scene;
  const stats = pick === 'block' ? { block: 6, energy: 3 } : { block: 0, energy: 4 };
  assert.equal(state.meta.deployment, null);
  assert.equal(restored.takeDeploymentTrigger({ ...result, receipts: armed.receipts }), null);
  assert.equal(restored.takeDeploymentTrigger({ ...result, replay: true }), null);
  assert.equal(restored.takeDeploymentTrigger({ ...result, signal: AbortSignal.abort() }), null);
  const cue = restored.takeDeploymentTrigger(result);
  assert.deepEqual(cue.stats, stats);
  assert.deepEqual(cue.cues, [{ id: 'dig.deploy', delayMs: 0, once: true }]);
  assert.match(cue.html, /data-deployment-triggered="true"/);
  assert.equal(restored.takeDeploymentTrigger(result), null);
  assert.equal(fight.combat.player.block, stats.block);
  assert.equal(fight.combat.player.energy, stats.energy);
  assert.equal(paint(state).takeDeploymentTrigger, undefined);
  assert.doesNotMatch(paint(state).html, /data-deployment-/);
  const turnTwo = play(state, { type: 'END_TURN' });
  assert.equal(turnTwo.state.actor.activeLeg.scene.combat.turn, 2);
  assert.equal(screen.takeDeploymentTrigger(turnTwo), null);
  const second = nextFight(state);
  assert.deepEqual(second.actor.activeLeg.scene.origin.opening, { block: 0, energy: 0, refitId: null });
  assert.equal(screen.takeDeploymentTrigger({ ...result, state: second }), null);
  assert.doesNotMatch(paint(second).html, /data-deployment-/);
});

test('recall before or after arming voids the choice and the next opening', () => {
  for (const state of [ore, play(ore, deploy('energy')).state]) {
    const previous = paint(state);
    const back = play(state, recall);
    assert.equal(previous.takeDeploymentTrigger?.(back) ?? null, null);
    const embark = api.arcPublic(back.state).choices.find(c => c.enabled && c.key.startsWith('embark/'));
    const resumed = play(back.state, embark.intent).state;
    assert.doesNotMatch(paint(resumed).html, /data-deployment-/);
    const result = door(resumed);
    assert.deepEqual(result.state.actor.activeLeg.scene.origin.opening, { block: 0, energy: 0, refitId: null });
    assert.equal(result.receipts.some(r => r.kind === 'deployed'), false);
    assert.doesNotMatch(paint(result.state).html, /data-deployment-/);
  }
});
