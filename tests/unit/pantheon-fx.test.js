import test from 'node:test';
import assert from 'node:assert/strict';
import { capturePantheon, planPantheon, playPantheon } from '../../src/ui/pantheon-fx.js';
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
    const shot = capturePantheon(layout(before.handCap), before, command, 'en');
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
const cards = [
  [0, 'A A L C0x', 'hoop', 180, 70], [499, double.commands, 'twins', 170, 60],
  [14, 'A A L C20', 'peek', 330, 110], [1, 'A L C10', 'double', 250, 85],
  [2, 'A A L C2x', 'astrolabe', 460, 145], [0, 'A A A L C1x', 'rings', 180, 68],
  [3, 'A A L C10', 'moon', 300, 100],
];
const toasts = [[0, 'A'], [0, 'A A L C0x T0'], [499, claim.commands], [72, 'A A A A A L T2'],
  [109, 'A A A A A L T1'], [3, 'A A A A L T1'], [108, 'A A A A A A A A L T0'],
  [0, 'A A A L C1x T0'], [0, 'A A A A L C0x T2'], [1, 'A A A'], [57, 'A A A A A']];
const cases = [[0, 'L'], [0, 'R'], [57, trial.commands], ...cards, ...toasts, [23, 'A A L C10 C11'],
  [4, 'A A A L C20 C0x'], [14, 'A A L C20 C10'], [4, 'A A L C00 C10']];

test('capture reads each anchor once, projects nested public fields and refuses incomplete shots', () => {
  const { before, command } = structuredClone(play(57, trial.commands).shot);
  const root = layout(5);
  const fail = () => assert.fail('private access');
  for (const o of [before, before.hand[0], before.last, before.last.faces[0]])
    Object.defineProperty(o, 'seed', { get: fail, enumerable: true });
  const shot = capturePantheon(root, before, command, 'zh');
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
    assert.equal(p.duration, fast ? 260 : 820);
    assert.deepEqual(all(p, 'hop').map(c => c.slots), [[0, 1], [1, 2], [0, 1], [1, 2]].slice(0, fast ? 3 : 4));
    assert.deepEqual(sounds(p, 'slide'), fast ? [50, 122, 185] : [155, 335, 500, 650]);
    assert.deepEqual(sounds(p, 'slam'), [fast ? 35 : 110]);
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
      assert.equal(p.duration, fast ? 350 : 1100);
      assert.equal(one(p, 'playerSweep').at, one(p, 'keeperSweep').at);
      assert.equal(one(p, 'playerDelta').value, last.playerTipsy - before.playerTipsy);
      assert.equal(one(p, 'keeperDelta').value, last.keeperTipsy - before.keeperTipsy);
      assert.equal(one(p, 'keeperSip').at, fast ? 120 : 380);
      assert.equal(one(p, 'reach').slot, last.opponent);
      assert.equal(one(p, 'reach').at, fast ? 70 : 220);
      assert.deepEqual(sounds(p, 'clink'), last.mine.length ? [fast ? 132 : 415] : []);
      assert.deepEqual(all(p, 'discard').map(c => c.face), last.discarded);
      const cards = all(p, a.after.phase === 'tray' ? 'receive' : 'recap');
      assert.deepEqual(cards.map(c => c.face), last.received);
      assert.deepEqual(cards.map(c => c.slots[0]), last.mine);
      if (cards.length) assert.equal(cards[0].at, fast ? 214 : 670);
      assert.equal(!!one(p, 'reverse'), last.trialIds.includes('reverse'));
      assert.equal(!!one(p, 'trial'), !!(a.after.phase === 'tray' && a.after.trialIds.length));
    }
    for (const stale of [null, before.last]) assert.equal(planPantheon(a.shot, { ...a.after, last: stale }).duration, 0);
  }
  const trial = plan(play(57, 'A A A A A'));
  assert.equal(one(trial, 'trial').duration, 150);
  assert.deepEqual(one(trial, 'trial').face.split('+').sort(), ['seal', 'ward']);
  assert.equal(sounds(trial, 'seal').length, 1);
  assert.deepEqual(sounds(plan(play(0, 'A A A A')), 'pulse'), [730]);
});

test('Chariot, Lovers and Fool use actual recipients and transfers', () => {
  const smash = plan(play(0, 'A A L C0x T0'));
  assert.equal(one(smash, 'wreck').slot, 0);
  assert.equal(one(smash, 'shards').value, 7);
  assert.equal(one(smash, 'drops').value, 3);
  assert.ok(one(smash, 'shield'));
  assert.deepEqual(sounds(smash, 'crash'), [95]);
  assert.equal(sounds(smash, 'gulp').length, 1);
  assert.equal(sounds(smash, 'deal').length, 0);
  const lovers = plan(play(0, 'A A A L C1x T0'));
  assert.equal(one(lovers, 'playerDelta').value, 0);
  assert.equal(one(lovers, 'keeperDelta').value, 9);
  assert.ok(one(lovers, 'tether').value > 0);
  const zero = plan(play(0, 'A A A A L C0x T2'));
  assert.ok(one(zero, 'retract'));
  assert.deepEqual(sounds(zero, 'tether'), []);
  for (const fast of [false, true]) {
    const p = plan(play(499, claim.commands), fast);
    assert.deepEqual(all(p, 'sip').map(c => c.slot), [0, 1]);
    assert.equal(one(p, 'shove').slot, 2);
    assert.deepEqual(sounds(p, 'gulp'), fast ? [170, 192] : [535, 605]);
    assert.deepEqual(all(p, 'recap').map(c => c.at), fast ? [214, 230] : [670, 715]);
    assert.equal(one(p, 'hitstop').duration, fast ? 12 : 42);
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
    appendChild(el) { el.parent = this; this.children.push(el); }
    remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
    set innerHTML(markup) { this.appendChild(new Node('svg')); this.markup = markup; }
    setAttribute(name, value) { this[name] = value; }
    addEventListener(name, fn) { this.events[name] = fn; }
    focus() { this.events.focus(); }
    emit(name, key) {
      const event = { key, pointerId: 1, preventDefault() { this.blocked = true; }, stopPropagation() { this.stopped = true; } };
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
  return { overlay, start, clean, timers, animations, sounds, finished, clock: () => [...animations].find(a => a.onfinish),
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
    assert.equal(ms, 1220);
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
