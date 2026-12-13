import test from 'node:test';
import assert from 'node:assert/strict';
import { capturePantheon, planPantheon, playPantheon } from '../../src/ui/pantheon-fx.js';
import { paintPantheonArt, PANTHEON_ART } from '../../src/ui/pantheon-art.js';
import { mountPantheonAudio } from '../../src/ui/pantheon-audio.js';
import { tavernCodec } from '../../src/ui/tavern-storage.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { cupCommands, double, claim, trial } from '../fixtures/pantheon-cup.js';
import { openCup, trainedCup } from '../fixtures/tavern.js';

function freeze(data) {
  if (data && typeof data === 'object' && !Object.isFrozen(data)) {
    Object.values(data).forEach(freeze);
    Object.freeze(data);
  }
  return data;
}

function layout(cap, missing) {
  const reads = [];
  function node(name, x, y, width, height) {
    return { getBoundingClientRect() {
      reads.push(name);
      return { x: x + 22, y: y + 13, width, height };
    } };
  }
  const anchors = {
    '[data-stage]': node('keeper', 90, 42, 180, 126),
    '[data-meter="player"]': node('p', 4, 42, 80, 90),
    '[data-meter="keeper"]': node('k', 276, 42, 80, 90),
    '[data-rail]': node('rail', 10, 580, 340, 50),
  };
  for (let i = 0; i < 3; i++) anchors['[data-art-box="' + i + '"]'] = node('cup' + i, 10 + 115 * i, 285, 105, 122);
  for (let i = 0; i < cap; i++) anchors['[data-tarot-slot="' + i + '"]'] = node('hand' + i, 10 + 68 * i, 478, 62, 92);
  delete anchors[missing];
  return { ...node('board', 0, 0, 360, 640), reads, querySelector: selector => anchors[selector] };
}

const fixtures = new Map();
function play(seed, path) {
  const commands = typeof path === 'string' ? cupCommands(path) : path;
  const key = JSON.stringify([seed, commands]);
  if (!fixtures.has(key)) {
    const raw = tavernCodec.encode(openCup({ seed, commands: commands.slice(0, -1) }, seed === 57 ? trainedCup() : null));
    const state = tavernCodec.decode(raw).run.state;
    const before = tavernRules.replay(state.active).scene.view;
    const command = commands.at(-1);
    const shot = capturePantheon(layout(5), before, command, 'en');
    assert.ok(shot, key);
    const next = tavernRules.advance(state, command);
    const projection = tavernRules.replay(next.active ?? next.last);
    const after = projection.scene?.view ?? projection.receipt;
    fixtures.set(key, freeze({ shot, after }));
  }
  return fixtures.get(key);
}

const plan = ({ shot, after }, fast = false) => planPantheon(shot, after, fast ? 'fast' : 'standard');
const all = (p, kind) => p.cues.filter(c => c.kind === kind);
const one = (p, kind) => all(p, kind)[0];
const sounds = (p, id) => p.audio.filter(c => c.id === id).map(c => c.at);
function windowOf(p, kind, i = 0) {
  const { at, duration } = all(p, kind)[i];
  return [at, at + duration];
}
const cards = [
  [0, 'A A L C0x', 'hoop', 850, 300], [499, double.commands, 'twins', 900, 300],
  [14, 'A A L C20', 'peek', 1000, 340], [1, 'A L C10', 'double', 950, 330],
  [2, 'A A L C2x', 'astrolabe', 1200, 410], [0, 'A A A L C1x', 'rings', 900, 310],
  [3, 'A A L C10', 'moon', 950, 330],
];
const toasts = [[0, 'A'], [0, 'A A L C0x T0'], [499, claim.commands], [72, 'A A A A A L T2'],
  [109, 'A A A A A L T1'], [3, 'A A A A L T1'], [108, 'A A A A A A A A L T0'],
  [0, 'A A A L C1x T0'], [0, 'A A A A L C0x T2'], [1, 'A A A'], [57, 'A A A A A']];
toasts.push([0, 'A L T2'], [3, 'A A L C10 T0'], [0, 'A A A A'], [0, 'A A A A L C1x T0'],
  [1, 'A A L C2x T0'], [14, 'A A L C0x T0'], [109, 'A A A A A L C2x T1'], [6, 'A A']);
const cases = [[0, 'L'], [0, 'R'], [57, trial.commands], ...cards, ...toasts, [23, 'A A L C10 C11'],
  [4, 'A A A L C20 C0x'], [14, 'A A L C20 C10'], [4, 'A A L C00 C10']];

test('capture reads each anchor once, projects nested public fields and refuses incomplete shots', () => {
  const { before, command } = structuredClone(play(57, trial.commands).shot);
  const root = layout(5);
  const fail = () => assert.fail('private access');
  for (const o of [before, before.hand[0], before.last, before.last.faces[0]])
    Object.defineProperty(o, 'seed', { get: fail, enumerable: true });
  const shot = capturePantheon(root, before, command, 'zh');
  const fractional = layout(5);
  fractional.querySelectorAll = selector => {
    assert.equal(selector, '.tarot > *');
    return Array.from({ length: 5 }, (_, i) => ({
      getBoundingClientRect: () => ({ x: 32.25 + i * 68, y: 491.5, width: 62.25, height: 92.125 }),
    }));
  };
  assert.deepEqual(capturePantheon(fractional, before, command, 'zh').rects.hand[0],
    { x: 10.25, y: 478.5, w: 62.25, h: 92.125 });
  assert.equal(root.reads.length, 13);
  assert.equal(new Set(root.reads).size, 13);
  assert.deepEqual(shot.rects.cups[2], { x: 240, y: 285, w: 105, h: 122 });
  assert.equal(shot.rects.hand.length, 5);
  assert.equal(shot.before.hand.filter(c => c.why === 'seal').length, 4);
  assert.deepEqual(structuredClone(shot), shot);
  assert.ok(!JSON.stringify(shot).includes('seed'));
  assert.notEqual(shot.before.hand[0], before.hand[0]);
  assert.notEqual(shot.before.last.faces[0], before.last.faces[0]);
  assert.notEqual(shot.command, command);
  for (const args of [[null, before, command], [root, {}, command], [layout(5, '[data-rail]'), before, command],
    [root, before, ['mg-claim', 'gold']], [root, before, ['mg-cup-lock', '0']], [root, before, ['mg-cup-card', '3-x']]])
    assert.equal(capturePantheon(...args, 'zh'), null);
});

test('all committed actions have deterministic, bounded schedules and one reduced paper tap', () => {
  for (const [seed, path] of cases) {
    const action = play(seed, path);
    assert.deepEqual(planPantheon(action.shot, action.after), plan(action));
    for (const speed of [null, 'slow', 1, '']) for (const reduced of [false, true])
      assert.deepEqual(planPantheon(action.shot, action.after, speed, reduced), { duration: 0, cues: [], audio: [] });
    for (const fast of [false, true]) {
      const p = plan(action, fast);
      assert.deepEqual(p, plan(action, fast));
      assert.ok(p.duration > 0);
      for (const list of [p.cues, p.audio]) list.forEach(({ at, duration }, i) => {
        assert.ok(at >= 0 && at < p.duration && (!i || at >= list[i - 1].at));
        if (duration != null) assert.ok(duration > 0 && duration + at <= p.duration);
      });
      assert.deepEqual(planPantheon(action.shot, action.after, fast ? 'fast' : 'standard', true),
        { duration: 0, cues: [], audio: [{ at: 0, id: 'deal', pan: 0 }] });
    }
  }
});

test('reroll and fixed lock paths have no dependence on hidden state or stale Toast', () => {
  const reroll = play(0, 'R');
  assert.equal(plan(reroll).duration, 240);
  assert.equal(plan(reroll, true).duration, 90);
  assert.deepEqual(plan(reroll).cues.map(c => c.kind), ['trayOut', 'trayIn']);
  const lock = play(0, 'L');
  for (const fast of [false, true]) {
    const p = plan(lock, fast);
    assert.equal(p.duration, fast ? 500 : 1450);
    const delays = fast ? [0, 7, 14] : [0, 20, 40];
    assert.deepEqual(all(p, 'drop').map(c => c.at), delays);
    for (const k of ['dust', 'squash']) {
      assert.deepEqual(all(p, k).map(c => c.at), delays.map(d => d + (fast ? 66 : 190)));
      assert.ok(all(p, k).every(c => c.at + c.duration === (fast ? 100 : 300)));
    }
    assert.equal(one(p, 'brake').duration, fast ? 45 : 100);
    assert.equal(one(p, 'smoke').at + one(p, 'smoke').duration, fast ? 155 : 460);
    assert.deepEqual(all(p, 'hop').map(c => c.slots), [[0, 1], [1, 2], [0, 1], [1, 2]].slice(0, fast ? 3 : 4));
    assert.deepEqual(sounds(p, 'slide'), fast ? [100, 235, 355] : [300, 610, 900, 1150]);
    assert.deepEqual(sounds(p, 'slam'), [fast ? 66 : 190]);
    assert.deepEqual(p, plan(play(57, trial.commands), fast));
  }
  for (const action of [lock, play(1, 'A L C10'), play(3, 'A A L C10')]) {
    const copy = structuredClone(action);
    for (const obj of [copy.shot.before, copy.after]) {
      obj.cups.reverse();
      for (const key of ['rng', 'seed', 'game', 'private'])
        Object.defineProperty(obj, key, { get() { assert.fail(key); } });
      for (const c of obj.cups) Object.defineProperty(c, 'secret', { get() { assert.fail('secret'); } });
    }
    assert.deepEqual(plan(freeze(copy)), plan(action));
  }
});

test('seven casts, Toll precedes cast, finishers never drink early', () => {
  for (const [seed, path, kind, standard, fast] of cards) {
    const a = play(seed, path), p = plan(a);
    assert.equal(p.duration, standard);
    assert.equal(plan(a, true).duration, fast);
    for (const quick of [false, true]) {
      const q = plan(a, quick), start = quick ? 166 : 490, rise = quick ? 88 : 250;
      const toll = a.shot.before.trialIds.includes('toll') ? quick ? 30 : 90 : 0;
      const beat = f => start + Math.round(((quick ? fast : standard) - start) * f);
      assert.deepEqual(sounds(q, 'flip'), [toll]);
      assert.deepEqual(windowOf(q, 'cast'), [toll, rise]);
      assert.deepEqual(windowOf(q, 'hero'), [rise, start]);
      assert.deepEqual(windowOf(q, 'release'), [start, beat(.25)]);
      if (toll) assert.deepEqual(windowOf(q, 'toll'), [0, toll]);
      if (kind === 'peek') {
        assert.equal(one(q, 'reveal').at, beat(.45));
        assert.equal(one(q, 'inspect').at, beat(.8));
      }
      if (kind === 'moon') assert.equal(one(q, 'ice').at, beat(.36));
      if (kind === 'astrolabe') assert.equal(one(q, 'fan').at, beat(.5));
      assert.equal(one(q, kind).at, ['moon', 'double'].includes(kind) ? beat(.6) : start);
    }
    assert.ok(one(p, kind));
    assert.equal(one(p, 'sip'), undefined);
    assert.equal(one(p, 'trial'), undefined);
    if (a.shot.before.trialIds.includes('toll')) {
      assert.equal(one(p, 'toll').value, 1);
      assert.ok(one(p, 'cast').at > sounds(p, 'seal')[0]);
    }
  }
  assert.deepEqual(all(plan(play(14, 'A A L C20')), 'reveal').map(c => c.face), ['hecate']);
  const deduction = plan(play(23, 'A A L C10 C11'));
  assert.equal(sounds(deduction, 'peek').length, 1);
  assert.deepEqual(all(deduction, 'reveal').map(c => c.slot), [1, 2]);
  assert.ok(all(deduction, 'reveal')[1].at > one(deduction, 'reveal').at);
  const negative = play(14, 'A A L C20 C10');
  assert.equal(negative.after.cups[0].value, -4);
  assert.equal(one(plan(negative), 'double').value, 2);
  assert.equal(one(plan(play(1, 'A L C10')), 'reveal'), undefined);
  const ice = play(4, 'A A L C00 C10');
  assert.equal(ice.shot.before.cups[0].mark, 'double');
  assert.equal(one(plan(ice), 'moon').value, -3);
  assert.equal(one(plan(ice), 'ice').value, 3);
  assert.equal(ice.after.cups[0].id, null);
  const world = play(4, 'A A A L C20 C0x'), p = plan(world);
  assert.equal(all(p, 'known').length, 1);
  assert.equal(all(p, 'fan').length, 2);
  assert.equal(all(p, 'collapse').length, 2);
  const [from, to] = one(p, 'known').slots;
  assert.equal(world.shot.before.cups[from].id, world.after.cups[to].id);
  assert.deepEqual(all(plan(play(2, 'A A L C2x')), 'fan').map(c => c.value), play(2, 'A A L C2x').after.cups.map(c => c.value));
});

test('Toast uses the completed round, simultaneous actual deltas, FIFO and the right destination', () => {
  for (const [seed, path] of toasts) {
    const a = play(seed, path), { last } = a.after;
    const { before } = a.shot;
    for (const fast of [false, true]) {
      const p = plan(a, fast);
      const count = last.mine.length;
      const A = (fast ? [500, before.finisher === 'cupid' ? 420 : 360, 410] :
        [1460, before.finisher === 'cupid' ? 1480 : 1080, 1400])[count];
      const B = last.trialIds.length ? (fast ? 180 : 720) : (fast ? 170 : 560);
      const C = (fast ? [180, 320, 360] : [560, 940, 1160])[count];
      const D = a.after.outcome ? (fast ? 150 : 680) :
        last.saved || a.after.trialIds.length ? (fast ? 150 : 620) : last.trialIds.length ? (fast ? 150 : 460) : fast ? 90 : 220;
      assert.equal(p.duration, A + B + C + D);
      assert.equal(one(p, 'playerSweep').at, A);
      assert.equal(one(p, 'playerSweep').duration, Math.round(.68 * B));
      assert.ok(sounds(p, 'gulp').every(ms => ms < A));
      assert.equal(one(p, 'playerSweep').at, one(p, 'keeperSweep').at);
      assert.equal(one(p, 'playerDelta')?.value ?? 0, last.playerTipsy - before.playerTipsy);
      assert.equal(one(p, 'keeperDelta')?.value ?? 0, last.keeperTipsy - before.keeperTipsy);
      assert.equal(one(p, 'keeperSip').at, count ? fast ? 210 : 650 : fast ? 290 : 860);
      assert.equal(one(p, 'reach').slot, last.opponent);
      assert.equal(one(p, 'reach').at, count ? fast ? 105 : 320 : fast ? 180 : 540);
      assert.deepEqual(sounds(p, 'clink'), last.mine.length ? [fast ? 185 : 580] : []);
      assert.deepEqual(all(p, 'discard').map(c => c.face), last.discarded);
      const cards = all(p, a.after.phase === 'tray' ? 'receive' : 'recap');
      assert.deepEqual(cards.map(c => c.face), last.received);
      assert.deepEqual(cards.map(c => c.slots[0]), last.mine);
      cards.forEach((c, i) => {
        const base = A + B + i * (fast ? 40 : 150);
        assert.equal(c.slots[1], before.hand.length - last.discarded.length + i);
        const windows = fast ? [[0, 60], [30, 90], [60, 120], [120, 250], [250, 320]] :
          [[0, 210], [120, 290], [210, 370], [370, count === 2 ? 810 : 740], count === 2 ? [810, 1010] : [740, 940]];
        ['essence', 'tarotBack', 'flip', 'manifest', c.kind].forEach((kind, k) => {
          const track = all(p, kind)[i];
          assert.deepEqual([track.at - base, track.at + track.duration - base], windows[k]);
          assert.deepEqual(track.slots, c.slots);
          assert.equal(track.face, last.received[i]);
        });
      });
      assert.deepEqual(sounds(p, 'deal'), a.after.outcome ? [] : cards.map(c => c.at + c.duration - 50));
      assert.deepEqual(sounds(p, 'condense'), count ? [A + B] : []);
      assert.deepEqual(sounds(p, 'burn'), last.discarded.length ? [A + B] : []);
      assert.deepEqual(sounds(p, 'flip'), count ? fast ? [A + B + 90] :
        last.mine.map((_, i) => A + B + 290 + i * 150) : []);
      assert.equal(!!one(p, 'reverse'), last.trialIds.includes('reverse'));
      assert.equal(!!one(p, 'trial'), !!(a.after.phase === 'tray' && a.after.trialIds.length));
    }
    for (const stale of [null, before.last]) assert.equal(planPantheon(a.shot, { ...a.after, last: stale }).duration, 0);
  }
  const trial = plan(play(57, 'A A A A A'));
  assert.equal(one(trial, 'trial').duration, 186);
  assert.deepEqual(one(trial, 'trial').face.split('+').sort(), ['seal', 'ward']);
  assert.equal(sounds(trial, 'seal').length, 1);
  assert.deepEqual(sounds(plan(play(0, 'A A A A')), 'pulse'), [1181]);
});

test('Chariot, Lovers and Fool use actual recipients and transfers', () => {
  const smash = plan(play(0, 'A A L C0x T0'));
  assert.equal(one(smash, 'wreck').slot, 0);
  assert.equal(one(smash, 'shards').value, 7);
  assert.equal(one(smash, 'drops').value, 3);
  assert.ok(one(smash, 'shield'));
  assert.deepEqual(sounds(smash, 'crash'), [230]);
  assert.equal(sounds(smash, 'gulp').length, 1);
  assert.equal(sounds(smash, 'deal').length, 0);
  const lovers = plan(play(0, 'A A A L C1x T0'));
  assert.equal(one(lovers, 'playerDelta'), undefined);
  assert.equal(one(lovers, 'keeperDelta').value, 9);
  assert.ok(one(lovers, 'tether').value > 0);
  const zero = plan(play(0, 'A A A A L C0x T2'));
  assert.ok(one(zero, 'retract'));
  assert.deepEqual(sounds(zero, 'tether'), []);
  for (const fast of [false, true]) {
    const p = plan(play(499, claim.commands), fast);
    assert.deepEqual(all(p, 'sip').map(c => c.slot), [0, 1]);
    assert.equal(one(p, 'shove').slot, 2);
    assert.deepEqual(sounds(p, 'gulp'), fast ? [264, 369] : [855, 1230]);
    assert.deepEqual(all(p, 'recap').map(c => c.at), fast ? [830, 870] : [2770, 2920]);
    assert.equal(one(p, 'hitstop').duration, fast ? 16 : 58);
    assert.equal(one(p, 'overkill').value, 7);
    assert.equal(one(p, 'coins').value, 6);
  }
});

test('Ward save, both double knockouts, and points win stay distinct', () => {
  const save = plan(play(72, 'A A A A A L T2'));
  assert.equal(one(save, 'wardSave').value, 12);
  assert.equal(one(save, 'ko'), undefined);
  assert.deepEqual(sounds(save, 'bell'), []);
  for (const [seed, path] of [[109, 'A A A A A L T1'], [3, 'A A A A L T1']]) {
    const a = play(seed, path), p = plan(a);
    assert.equal(a.after.outcome, 'draw');
    assert.equal(!!one(p, 'wardBreak'), seed === 109);
    assert.ok(one(p, 'ko') && one(p, 'passout'));
    assert.ok(!one(p, 'coins') && !one(p, 'overkill'));
    assert.deepEqual(sounds(p, 'pulse'), []);
  }
  const points = plan(play(108, 'A A A A A A A A L T0'));
  assert.ok(one(points, 'salute'));
  assert.equal(one(points, 'ko'), undefined);
});

test('worked totals, Act I hand-offs, reactions and final impacts are exact in both modes', () => {
  for (const [seed, path, standard, fast] of [
    [0, 'A', 2800, 940], [14, 'A A L C0x T0', 3960, 1100], [0, 'A A A L C1x T0', 3200, 1000],
    [1, 'A A', 3200, 1000], [0, 'A A L C0x T0', 3200, 1010], [5, 'A A A L C2x T0', 3340, 1030],
    [0, 'A A A A L C1x T0', 3740, 1090], [3, 'A A A A L T1', 3260, 1000], [499, claim.commands, 3800, 1090],
  ]) {
    const a = play(seed, path);
    assert.deepEqual([plan(a).duration, plan(a, true).duration], [standard, fast]);
  }
  for (const fast of [false, true]) {
    const check = (p, tracks) => {
      for (const [kind, a, b, x, y] of tracks)
        assert.deepEqual(windowOf(p, kind), fast ? [x, y] : [a, b], kind);
    };
    const toast = plan(play(0, 'A'), fast);
    check(toast, [['lid', 0, 180, 0, 60], ['reach', 320, 520, 105, 165], ['meet', 520, 650, 165, 210], ['clink', 580, 650, 185, 210],
      ['sip', 650, 1080, 210, 360], ['keeperSip', 650, 1080, 210, 360], ['surge', 1080, 1556, 360, 505],
      ['keeperReact', 1237, 1517, 408, 493], ['pose', 1332, 1517, 437, 493]]);
    assert.deepEqual(sounds(toast, 'pour'), [fast ? 220 : 680]);
    assert.deepEqual(sounds(toast, 'gulp'), [fast ? 292 : 880]);
    assert.deepEqual(sounds(toast, 'throb'), [fast ? 360 : 1080]);
    const smash = plan(play(0, 'A A L C0x T0'), fast);
    check(smash, [['hammer', 0, 230, 0, 80], ['crack', 230, 510, 80, 170], ['shards', 230, 510, 80, 170],
      ['drops', 230, 510, 80, 170], ['wreck', 290, 3200, 100, 1010], ['shield', 350, 2180, 120, 680],
      ['reach', 540, 860, 180, 290], ['keeperSip', 860, 1460, 290, 500], ['noDraw', 2180, 2740, 680, 860]]);
    assert.deepEqual(sounds(smash, 'gulp'), [fast ? 395 : 1160]);
    for (const kind of ['sip', 'clink', 'essence', 'tarotBack', 'flip', 'receive', 'recap']) assert.ok(!one(smash, kind));
    check(plan(play(0, 'A A A L C1x T0'), fast), [['tether', 1030, 1480, 340, 420]]);
    check(plan(play(0, 'A A A A L C0x T2'), fast), [['retract', 1030, 1480, 340, 420]]);
    const dual = plan(play(0, 'A A A A L C1x T0'), fast);
    check(dual, [['sip', 650, 990, 210, 302], ['keeperSip', 650, 990, 210, 302],
      ['discard', 1960, 2200, 580, 660], ['shift', 2200, 2400, 660, 725]]);
    assert.deepEqual(windowOf(dual, 'sip', 1), fast ? [302, 410] : [990, 1400]);
    assert.equal(sounds(dual, 'pour').length, fast ? 1 : 2);
    assert.deepEqual(all(dual, 'sip').map(c => c.value), [undefined, undefined]);
    const over = plan(play(499, claim.commands), fast);
    check(over, [['hitstop', 3120, 3178, 940, 956], ['jolt', 3178, 3288, 956, 991],
      ['overkill', 3419, 3800, 1006, 1090]]);
    check(plan(play(109, 'A A A A A L T1'), fast), [['wardBreak', 2740, 2876, 860, 890],
      ['hitstop', 2876, 2934, 890, 906]]);
    const high = plan(play(0, 'A A A A'), fast);
    assert.deepEqual(sounds(high, 'pulse'), fast ? [] : [1181]);
    assert.deepEqual(sounds(high, 'throb'), fast ? [360] : []);
  }
});

test('bad receipts and mismatched FIFO, slots and rounds never even play reduced audio', () => {
  for (const corrupt of [
    l => l.mine.push(0), l => l.mine.reverse(), l => l.mine[0] = 3, l => l.opponent = l.mine[0],
    l => l.opponent = -1, l => l.smashed = 2, l => l.received.pop(), l => l.received.reverse(),
    l => l.faces[1].id = 'unknown', l => l.discarded[0] = 'hecate', l => l.round++,
    (_, a) => a.hand.pop(), (_, a) => a.hand[2].id = 'zeus', (_, a) => a.hand[2].slot = 3,
    (_, a) => a.round--, (_, a) => delete a.trialIds,
  ]) {
    const { shot, after } = structuredClone(play(0, 'A A A A L C1x T0'));
    corrupt(after.last, after);
    for (const reduced of [false, true])
      assert.deepEqual(planPantheon(shot, after, undefined, reduced), { duration: 0, cues: [], audio: [] });
  }
});

function harness(t) {
  const timers = new Map(), animations = new Set(), sounds = [], finished = [];
  let stops = 0, failure;
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { timers.set(fn, ms); return fn; });
  t.mock.method(globalThis, 'clearTimeout', id => timers.delete(id));
  class Node {
    constructor(tag) {
      this.ownerDocument = { createElement: name => new Node(name) };
      this.tag = tag;
      this.children = [];
      this.style = {};
      this.dataset = {};
      this.events = {};
      if (failure === 'missing') this.animate = undefined;
    }
    get firstChild() { return this.children[0]; }
    get isConnected() { return this.tag === 'overlay' || !!this.parent?.isConnected; }
    appendChild(el) { el.parent = this; this.children.push(el); }
    remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
    replaceChildren(child) {
      for (const el of this.children) el.parent = null;
      this.children = [];
      this.appendChild(child);
    }
    set innerHTML(markup) {
      const svg = new Node('svg');
      svg.markup = markup;
      this.replaceChildren(svg);
    }
    setAttribute(name, value) { this[name] = value; }
    addEventListener(name, fn) { this.events[name] = fn; }
    focus() { this.events.focus(); }
    emit(name, key, pointerId = 1) {
      const event = { key, pointerId, preventDefault() { this.blocked = true; }, stopPropagation() { this.stopped = true; } };
      this.events[name](event);
      return event;
    }
    animate(frames, options) {
      if (failure === 'throws' && animations.size === 2) throw Error('WAAPI unavailable');
      const a = { node: this, frames, options, cancel: () => animations.delete(a) };
      animations.add(a);
      return a;
    }
  }
  const overlay = new Node('overlay');
  const win = overlay.ownerDocument.defaultView = new EventTarget();
  function emit(type, pointerId, detail = 1) {
    const event = Object.assign(new Event(type, { cancelable: true }), { pointerId, detail });
    win.dispatchEvent(event);
    return event.defaultPrevented;
  }
  const audio = {
    play(id, opts) { sounds.push({ id, ...opts }); },
    stop() { stops++; },
  };
  const start = (a, options) => playPantheon({ ...a, overlay, audio, onFinish: reason => finished.push(reason), ...options });
  function clean(count = 1) {
    assert.equal(overlay.children.length, 0);
    assert.equal(animations.size, 0);
    assert.equal(timers.size, 0);
    assert.equal(stops, count);
    assert.equal(finished.length, count);
  }
  return { overlay, emit, start, clean, timers, animations, sounds, finished, clock: () => [...animations].find(a => a.onfinish),
    skip: () => overlay.firstChild.children.find(n => n.tag === 'button'), fail: mode => { failure = mode; } };
}

test('each plan renders, only transforms and opacity move, art uses cache only, particles are bounded', t => {
  const h = harness(t);
  let count = 0;
  for (const [seed, path] of cases) for (const fast of [false, true]) {
    const a = play(seed, path), p = plan(a, fast), art = [];
    const flow = h.start(a, { pace: fast ? 'fast' : 'standard', paintArt: (key, el, signal, cache) => art.push({ key, signal, cache }) });
    assert.ok(flow.active, JSON.stringify([seed, path]));
    assert.equal(h.clock().options.duration, p.duration);
    assert.deepEqual([...h.timers.values()], [p.duration + 250]);
    for (const s of h.sounds) {
      assert.equal(s.short, fast && s.id === 'gulp' ? true : undefined);
      assert.equal(s.overkill, s.id === 'bell' && one(p, 'overkill') ? true : undefined);
    }
    const layer = h.overlay.firstChild;
    assert.equal(layer.dataset.pantheonFx, '');
    assert.equal(h.skip().dataset.control, 'pantheon-skip');
    assert.ok(h.skip().style.outline);
    assert.equal(layer.children.filter(e => e.tag === 'button').length, 1);
    assert.ok(layer.children.filter(e => e.dataset.particle).length <= 24);
    for (const e of layer.children.filter(e => e !== h.skip())) {
      assert.equal(e.style.pointerEvents, 'none');
      assert.equal(e['aria-hidden'], 'true');
    }
    for (const { frames, options } of h.animations) {
      assert.ok(options.duration > 0);
      assert.ok((options.delay ?? 0) + options.duration <= p.duration + .001);
      assert.doesNotMatch(JSON.stringify(frames), /NaN|undefined|Infinity/);
      let previous = 0;
      for (const { offset } of frames) if (offset !== undefined) {
        assert.ok(offset >= previous && offset <= 1);
        previous = offset;
      }
      for (const frame of frames) assert.ok(Object.keys(frame).every(k => ['opacity', 'transform', 'offset'].includes(k)));
    }
    if (one(p, 'hop')) {
      const track = name => [...h.animations].find(a => a.node.dataset.fx === name).frames[3].transform;
      assert.match(track('far'), /57.5px,-16px.*scale\(0.92\)/);
      assert.match(track('near'), /-57.5px,8px.*scale\(1.045\)/);
    }
    if (one(p, 'wardSave')) assert.ok(art.every(a => a.key !== 'keeper-ko'));
    assert.deepEqual(h.sounds.splice(0).map(({ id, delayMs, pan }) => ({ id, at: delayMs, pan })), p.audio);
    h.clock().onfinish();
    assert.ok(art.length && art.every(a => a.cache === true && a.signal.aborted));
    h.clean(++count);
  }
});

test('skip, cancel, abort, natural end and watchdog settle once over 30 cycles', t => {
  const h = harness(t), a = play(499, claim.commands);
  for (let i = 0; i < 30; i++) {
    const controller = new AbortController();
    const flow = h.start(a, { signal: controller.signal });
    const clock = h.clock(), [[timeout, ms]] = h.timers;
    assert.equal(ms, 4050);
    [flow.skip, flow.cancel, () => controller.abort(), clock.onfinish, timeout][i % 5]();
    assert.equal(flow.active, false);
    flow.skip();
    flow.cancel();
    controller.abort();
    clock.onfinish();
    timeout();
    assert.equal(h.finished[i], ['skip', 'cancel', 'cancel', 'done', 'done'][i % 5]);
    h.clean(i + 1);
  }
  assert.ok(h.sounds.every(s => s.signal.aborted));
});

test('held touch survives natural end and consumes its release and compatibility click', t => {
  const h = harness(t);
  const flow = h.start(play(499, claim.commands));
  const button = h.skip();
  button.emit('pointerdown');
  h.clock().onfinish();
  assert.equal(h.animations.size, 0);
  assert.ok(flow.active);
  assert.equal(button.emit('pointerup').stopped, true);
  assert.ok(flow.active);
  const e = button.emit('click');
  assert.ok(e.stopped && e.blocked);
  assert.deepEqual(h.finished, ['done']);
  h.clean();
  h.start(play(0, 'L'));
  h.skip().emit('pointerdown');
  h.clock().onfinish();
  h.skip().emit('pointercancel');
  h.clean(2);
});

test('native skip consumes click, Enter, Space and Escape', t => {
  const h = harness(t);
  for (const key of ['Enter', ' ', 'Escape', null]) {
    h.start(play(0, 'L'));
    const e = h.skip().emit(key ? 'keydown' : 'click', key);
    assert.ok(e.blocked && e.stopped);
  }
  assert.deepEqual(h.finished, Array(4).fill('skip'));
  h.clean(4);
});

test('missing or throwing WAAPI and pre-abort clean up immediately, reduced plays just one tap', t => {
  const h = harness(t), a = play(0, 'L');
  for (const mode of ['missing', 'throws']) {
    h.fail(mode);
    assert.equal(h.start(a).active, false);
  }
  h.start(a, { signal: AbortSignal.abort() });
  h.start(a, { reduced: true });
  assert.deepEqual(h.finished, ['done', 'done', 'cancel', 'done']);
  assert.deepEqual(h.sounds.map(s => s.id), ['deal']);
  h.clean(4);
});

test('default painter uses B1 SVG cold and independent decoded clones warm without requesting art during playback', async t => {
  const h = harness(t), action = play(0, 'L');
  const requests = [], decoded = new Set();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'Image', original);
    else delete globalThis.Image;
  });
  globalThis.Image = class {
    style = {};
    setAttribute(name, value) { this[name] = value; }
    set src(url) { this.url = url; requests.push(url); }
    async decode() {
      this.naturalWidth = 320;
      this.naturalHeight = 384;
      decoded.add(this);
    }
    cloneNode() { return { tag: 'img', source: this }; }
  };

  const keys = ['table-backdrop', 'keeper-calm', ...action.shot.before.tray.map(id => 'brew-' + id), 'cup-cloche'];
  const boxes = () => h.overlay.firstChild.children.filter(e => e.dataset.artKey);
  const cold = h.start(action);
  assert.ok(cold.active);
  assert.deepEqual([...new Set(boxes().map(e => e.dataset.artKey))], keys);
  for (const box of boxes()) {
    const { w, h } = PANTHEON_ART[box.dataset.artKey];
    assert.equal(box.firstChild.tag, 'svg');
    assert.ok(box.firstChild.markup.includes(`viewBox="0 0 ${w} ${h}"`));
    assert.match(box.firstChild.markup, /preserveAspectRatio="xMidY(Mid slice|Max meet)"/);
  }
  assert.deepEqual(requests, []);
  // Prime the same module cache through a separate mount while the cold batch is live.
  const host = h.overlay.ownerDocument.createElement('div');
  h.overlay.appendChild(host);
  for (const key of keys) {
    const box = host.ownerDocument.createElement('div');
    host.appendChild(box);
    paintPantheonArt(key, box);
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(decoded.size, keys.length);
  assert.deepEqual(requests, keys.map(key => PANTHEON_ART[key].src));
  assert.ok(host.children.every(e => e.firstChild.tag === 'img'));
  assert.ok(boxes().every(e => e.firstChild.tag === 'svg'));
  host.remove();
  cold.skip();
  h.clean();

  const warm = h.start(action);
  assert.ok(warm.active);
  const clones = boxes().map(e => e.firstChild);
  assert.ok(clones.length > keys.length);
  assert.equal(new Set(clones).size, clones.length);
  for (const box of boxes()) {
    assert.equal(box.children.length, 1);
    assert.equal(box.firstChild.tag, 'img');
    assert.ok(decoded.has(box.firstChild.source));
    assert.equal(box.firstChild.source.url, PANTHEON_ART[box.dataset.artKey].src);
  }
  assert.equal(requests.length, keys.length);
  warm.cancel();
  h.clean(2);

  // Chrome may re-fetch cloned images on a no-store origin. A detached paint
  // preserves the B1 SVGs when the page has already observed that behavior.
  const doc = h.overlay.ownerDocument;
  doc.defaultView = { performance: {
    getEntriesByName: src => src === requests[0] ? Array(2).fill({ initiatorType: 'img', transferSize: 64000 }) : [],
  } };
  doc.createDocumentFragment = () => doc.createElement('fragment');
  const noStore = h.start(action);
  assert.ok(noStore.active);
  assert.equal(boxes().length, clones.length);
  assert.ok(boxes().every(e => e.isConnected && e.firstChild.tag === 'svg'));
  assert.equal(requests.length, keys.length);
  noStore.skip();
  h.clean(3);
});

function audioContext() {
  const sources = [], nodes = [];
  function param() {
    return { setValueAtTime(hz) { this.initial = hz; }, linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {}, cancelAndHoldAtTime() {} };
  }
  function node(props) {
    const n = { ...props, connect(next) { this.next = next; }, disconnect() { this.next = null; } };
    nodes.push(n);
    return n;
  }
  function source() {
    const n = node({ frequency: param(), start(at) { this.at = at; }, stop(at) { this.end = at; } });
    sources.push(n);
    return n;
  }
  return {
    sources, nodes, state: 'suspended', currentTime: 1, destination: {}, sampleRate: 48000,
    resume() { this.state = 'running'; },
    close() { this.state = 'closed'; },
    createGain: () => node({ gain: param() }),
    createDynamicsCompressor: () => node({ threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }),
    createBuffer: (_, size) => ({ getChannelData: () => new Float32Array(size) }),
    createBiquadFilter: () => node({ frequency: param(), Q: {} }),
    createStereoPanner: () => node({ pan: {} }),
    createBufferSource: source, createOscillator: source,
  };
}

test('real B2 schedules lock and Overkill voices, skip and cancel release current and future sources', t => {
  const h = harness(t), ctx = audioContext();
  const audio = mountPantheonAudio({ events: new EventTarget(), createContext: () => ctx });
  audio.unlock({ isTrusted: true });
  const calls = t.mock.method(audio, 'play');
  const stop = t.mock.method(audio, 'stop');
  for (const [i, [action, reason]] of [[play(0, 'L'), 'skip'], [play(499, claim.commands), 'cancel']].entries()) {
    const offset = ctx.sources.length, base = ctx.currentTime, firstCall = calls.mock.callCount();
    const flow = h.start(action, { audio });
    const actual = calls.mock.calls.slice(firstCall).map(({ arguments: [id, opts] }) =>
      ({ id, at: opts.delayMs, pan: opts.pan }));
    assert.deepEqual(actual, plan(action).audio);
    const sources = ctx.sources.slice(offset);
    const starts = hz => sources.filter(s => s.frequency.initial === hz).map(s => Math.round((s.at - base) * 1000));
    if (reason === 'skip') {
      assert.deepEqual(starts(145), [190]);
      assert.deepEqual(starts(340), [300, 610, 900, 1150]);
      ctx.currentTime += .12;
    } else {
      assert.deepEqual(starts(620), [0, 320]);
      assert.deepEqual(starts(980), [580]);
      assert.deepEqual(starts(160), [855, 1230]);
      assert.deepEqual(starts(146), [3178]);
      assert.deepEqual(starts(1175), [3226]);
      ctx.currentTime += .025;
    }
    flow[reason]();
    assert.equal(stop.mock.callCount(), i + 1);
    assert.ok(sources.every(s => s.end <= ctx.currentTime + .012));
    assert.ok(sources.filter(s => s.at > ctx.currentTime).every(s => !s.next));
    ctx.currentTime += .02;
    for (const s of sources) s.onended?.();
    assert.ok(sources.every(s => !s.next && !s.onended));
    assert.equal(h.animations.size + h.timers.size + h.overlay.children.length, 0);
  }
  assert.deepEqual(h.finished, ['skip', 'cancel']);
  audio.dispose();
  assert.ok(ctx.nodes.every(n => !n.next));
  assert.equal(ctx.state, 'closed');
});

test('hard deadline hands off only stale presses, even across lost capture and reused ids', t => {
  const h = harness(t);
  const flow = h.start(play(14, 'A A L C0x T0'));
  const button = h.skip(), [[deadline, ms]] = h.timers;
  assert.equal(ms, 4210);
  for (const i of [3, 4, 5, 6]) button.emit('pointerdown', null, i);
  h.clock().onfinish();
  assert.ok(h.timers.has(deadline));
  assert.equal(h.animations.size, 0);
  button.emit('pointerup', null, 3);
  button.emit('lostpointercapture', null, 3);
  button.emit('lostpointercapture', null, 4);
  assert.ok(flow.active);
  deadline();
  assert.ok(!flow.active);
  assert.equal(h.overlay.children.length, 0);
  assert.equal(h.emit('click', 3, 0), false);
  assert.ok(h.emit('click', 3));
  assert.equal(h.emit('click', 3), false);
  assert.ok(h.emit('pointerup', 4));
  assert.ok(h.emit('click', 4));
  assert.equal(h.emit('click', 5), false);
  assert.ok(h.emit('pointerup', 5));
  for (const id of [6, 5, 7]) {
    for (const type of ['pointerdown', 'pointerup', 'click']) assert.equal(h.emit(type, id), false);
  }
  assert.deepEqual(h.finished, ['done']);
  h.clean();
});

test('two asynchronous releases consume clicks independently, and automatic loss keeps click protection', t => {
  const h = harness(t);
  const flow = h.start(play(0, 'L'));
  const button = h.skip();
  for (const id of [1, 2]) button.emit('pointerdown', null, id);
  h.clock().onfinish();
  for (const id of [1, 2]) {
    button.emit('pointerup', null, id);
    button.emit('lostpointercapture', null, id);
    assert.ok(flow.active);
    assert.ok(button.emit('click', null, id).blocked);
  }
  h.clean();
  const next = h.start(play(0, 'A'));
  h.skip().emit('pointerdown');
  h.clock().onfinish();
  h.skip().emit('lostpointercapture');
  assert.ok(!next.active);
  assert.ok(h.emit('pointerup', 1));
  const [[expire, ms]] = h.timers;
  assert.equal(ms, 350);
  expire();
  assert.equal(h.emit('click', 1), false);
  h.clean(2);
});

test('blur, abort, pagehide and pointer cancellation drop outstanding presses', t => {
  const h = harness(t);
  let rounds = 0;
  for (const type of ['blur', 'abort', 'pagehide', 'pointercancel']) for (const expired of [false, true]) {
    const controller = new AbortController();
    h.start(play(0, 'A'), { signal: controller.signal });
    h.skip().emit('pointerdown');
    h.clock().onfinish();
    if (expired) [...h.timers.keys()][0]();
    if (type === 'abort') controller.abort();
    else if (!expired && type === 'pointercancel') h.skip().emit(type);
    else h.emit(type, 1);
    assert.equal(h.emit('pointerup', 1), false);
    assert.equal(h.emit('click', 1), false);
    h.clean(++rounds);
  }
});

test('stepped counters have contiguous exclusive windows, including zero, cooling, Ward and overflow', t => {
  const h = harness(t);
  let rounds = 0;
  for (const [seed, path] of toasts) for (const fast of [false, true]) {
    const a = play(seed, path), l = a.after.last, before = a.shot.before;
    const flow = h.start(a, { pace: fast ? 'fast' : 'standard' });
    const B = l.trialIds.length ? fast ? 180 : 720 : fast ? 170 : 560;
    const A = (fast ? [500, before.finisher === 'cupid' ? 420 : 360, 410] :
      [1460, before.finisher === 'cupid' ? 1480 : 1080, 1400])[l.mine.length];
    for (const side of ['player', 'keeper']) {
      const old = before[side + 'Tipsy'], delta = l[side + 'Tipsy'] - old;
      const steps = Math.min(Math.abs(delta), 6);
      const frames = h.overlay.firstChild.children.filter(el => el.dataset.fx === side + 'Count');
      assert.equal(frames.length, steps + 1);
      let cursor = 0;
      frames.forEach((el, i) => {
        assert.equal(parseInt(el.textContent), old + (i ? Math.sign(delta) * Math.round(Math.abs(delta) * i / steps) : 0));
        if (!steps) return;
        const { delay, duration } = [...h.animations].find(a => a.node === el).options;
        assert.equal(delay, cursor);
        cursor += duration;
        assert.equal(cursor, i === steps ? h.clock().options.duration : A + Math.round(.68 * B * (i + 1) / steps));
      });
    }
    flow.cancel();
    h.clean(++rounds);
  }
  const cold = structuredClone(play(0, 'A L T2'));
  assert.equal(one(plan(cold), 'playerDelta').value, -1);
  assert.deepEqual(sounds(plan(cold), 'cool'), [1080]);
  cold.shot.before.playerTipsy = 0;
  const clamped = plan(cold);
  assert.equal(one(clamped, 'silver').slot, 2);
  for (const k of ['relief', 'surge', 'playerDelta']) assert.ok(!one(clamped, k));
  for (const k of ['cool', 'pulse', 'throb']) assert.deepEqual(sounds(clamped, k), []);
});

test('public snapshots suffice for planning and playback, including bare terminal receipt', t => {
  const h = harness(t);
  let count = 0, reads = 0;
  for (const [seed, path] of [[0, 'A'], [499, claim.commands], [14, 'A A L C0x T0'], [0, 'L']]) {
    const { shot, after } = structuredClone(play(seed, path));
    if (after.outcome) for (const key of ['phase', 'hand', 'cups', 'trialIds', 'playerTipsy', 'keeperTipsy'])
      delete after[key];
    for (const obj of [shot, shot.before, after, after.last, ...shot.before.hand, ...shot.before.cups,
      ...after.last?.faces ?? []].filter(Boolean))
      for (const key of ['rng', 'seed', 'game', 'private', 'ledger', 'order'])
        Object.defineProperty(obj, key, { enumerable: true, get() { reads++; throw Error(key); } });
    const captured = capturePantheon(layout(5), shot.before, shot.command, 'zh');
    assert.ok(captured);
    const p = planPantheon(captured, after);
    assert.ok(p.duration);
    const flow = h.start({ shot: captured, after });
    assert.ok(flow.active);
    if (after.outcome) {
      assert.deepEqual(sounds(p, 'deal'), []);
      assert.equal(all(p, 'recap').length, 2);
      assert.ok(h.overlay.firstChild.children.some(e => e.textContent === '本局回顾'));
    }
    flow.skip();
    h.clean(++count);
  }
  assert.equal(reads, 0);
});

test('cache-only scene and Tarot paints stay separate through SVG, decoded and canvas paths', t => {
  const h = harness(t);
  let count = 0;
  for (const mode of ['cold', 'decoded', 'canvas']) for (const [seed, path] of [
    [3, 'A A L C10 T0'], [0, 'A A A A L C1x T0'], [499, claim.commands], [1, 'A L C10'],
  ]) {
    const a = play(seed, path), paints = [];
    const flow = h.start(a, { paintArt(key, box, signal, cache) {
      const tag = mode === 'cold' ? 'svg' : key.startsWith('tarot-') && mode === 'canvas' ? 'canvas' : 'img';
      box.dataset.artKey = key;
      box.appendChild(box.ownerDocument.createElement(tag));
      paints.push({ key, box, signal, cache, tag });
    } });
    assert.ok(flow.active);
    const scene = paints.filter(p => !p.key.startsWith('tarot-'));
    assert.ok(scene.some(p => p.key === 'table-backdrop'));
    assert.ok(scene.every(p => p.box.parent === h.overlay.firstChild && PANTHEON_ART[p.key]));
    const cards = paints.filter(p => p.key.startsWith('tarot-'));
    assert.ok(cards.length);
    for (const { key, box, tag, cache } of cards) {
      assert.ok(cache && box.parent.dataset.fx);
      assert.equal(box.children.length, 1);
      assert.equal(box.firstChild.tag, tag);
      assert.equal(box.dataset.artKey, key);
      assert.ok(![...h.animations].some(a => a.node === box));
      if (['flip', 'tarotBack'].includes(box.parent.dataset.fx)) assert.equal(box.parent.children.length, 1);
    }
    const nodes = kind => cards.filter(p => p.box.parent.dataset.fx === kind).map(p => p.box.parent);
    if (a.shot.command[0] === 'mg-cup-take') {
      const ids = a.after.last.received;
      assert.deepEqual(nodes('manifest').map(e => e.firstChild.dataset.artKey), ids.map(id => 'tarot-' + id));
      assert.deepEqual(nodes('tarotBack').map(e => e.firstChild.dataset.artKey), ids.map(() => 'tarot-back'));
      assert.equal(nodes(a.after.outcome ? 'review' : 'landed').length, ids.length);
      if (ids.length === 2) {
        const [left, right] = nodes('manifest');
        assert.equal(parseFloat(right.style.left) - parseFloat(left.style.left), 108);
      } else {
        const [world] = nodes('manifest');
        assert.equal(world.style.width, '112px');
        assert.equal(world.style.height, '168px');
        assert.match(world.children.map(e => e.textContent).join(' '), /The World .*≥5 Zeus →/);
      }
    } else {
      assert.equal(nodes('hero')[0].firstChild.dataset.artKey, 'tarot-heracles');
    }
    flow.skip();
    assert.ok(paints.every(p => p.signal.aborted));
    h.clean(++count);
  }
});

test('all 22 URL timings include Tarot, repeated positive bytes force detached painting', t => {
  const h = harness(t), doc = h.overlay.ownerDocument;
  doc.createDocumentFragment = () => doc.createElement('fragment');
  const seen = new Set();
  let count = 0;
  for (const bytes of [0, 100]) {
    doc.defaultView.performance = { getEntriesByName(src) {
      seen.add(src);
      return src.endsWith('/tarot-back.webp') ? [100, bytes].map(transferSize => ({ initiatorType: 'img', transferSize })) : [];
    } };
    const connected = [];
    const flow = h.start(play(0, 'A'), { paintArt(key, box) { connected.push(box.isConnected); } });
    assert.ok(flow.active && connected.length);
    assert.ok(connected.every(value => value === !bytes));
    assert.equal(seen.size, 22);
    assert.equal([...seen].filter(src => src.includes('/tarot-')).length, 8);
    flow.skip();
    h.clean(++count);
  }
});

test('lock art, motion and sound depend solely on the public menu, and each vessel lasts until impact', t => {
  const h = harness(t);
  let rounds = 0;
  for (const pace of ['standard', 'fast']) {
    const batches = [220, 226].map(seed => {
      const a = play(seed, 'L'), art = [];
      const flow = h.start(a, { pace, paintArt(key, box) {
        art.push(key);
        box.dataset.artKey = key;
      } });
      assert.ok(flow.active);
      const motion = [...h.animations].map(({ node, frames, options }) =>
        ({ key: node.dataset.artKey, kind: node.dataset.fx, frames, options }));
      const vessels = motion.filter(m => m.key?.startsWith('brew-'));
      assert.deepEqual(vessels.map(m => m.key), a.shot.before.tray.map(id => 'brew-' + id));
      assert.deepEqual(vessels.map(m => m.options.duration), pace === 'fast' ? [66, 73, 80] : [190, 210, 230]);
      const captions = h.overlay.firstChild.children.map(e => e.textContent);
      const audio = h.sounds.splice(0).map(({ id, delayMs, pan }) => [id, delayMs, pan]);
      flow.cancel();
      h.clean(++rounds);
      return { art, motion, captions, audio };
    });
    assert.deepEqual(...batches);
  }
});

test('unused covered cups stay covered, exhausted seals never glow, and the tray only gets transient unlocks', t => {
  const h = harness(t);
  let count = 0;
  for (const [seed, path] of [[0, 'A'], [0, 'A A A A'], [57, trial.commands], [109, 'A A A A A L C2x T1']]) {
    const a = play(seed, path), { before } = a.shot, { last } = a.after;
    const keys = [];
    const flow = h.start(a, { paintArt(key) { keys.push(key); } });
    assert.ok(flow.active);
    const nodes = kind => h.overlay.firstChild.children.filter(e => e.dataset.fx === kind);
    if (a.shot.command[0] === 'mg-cup-lock') {
      assert.equal(nodes('card').flatMap(c => c.children).filter(n => n.dataset.seal === '' && n.firstChild?.firstChild?.tag === 'svg' && !n.textContent?.includes('\u26d3')).length, 4);
      assert.equal(nodes('playable').length, 1);
      assert.equal(nodes('unlock').length, 1);
    } else {
      const allowed = [...last.mine, last.opponent].map(slot => 'brew-' + last.faces[slot].id);
      assert.ok(keys.filter(key => key.startsWith('brew-')).every(key => allowed.includes(key)));
      if (a.after.phase === 'tray') {
        assert.equal(nodes('landing').length, last.mine.length);
        const retained = before.hand.slice(last.discarded.length);
        assert.equal(nodes('unlock').length, retained.filter((old, j) => before.playerTipsy < old.min &&
          last.playerTipsy >= a.after.hand[j].min && !a.after.hand[j].locked).length);
      }
    }
    flow.skip();
    h.clean(++count);
  }
});
