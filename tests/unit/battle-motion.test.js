import assert from 'node:assert/strict';
import test from 'node:test';
import { mountCombatImpact, stageStagger, stageStrike } from '../../src/ui/combat-impact-view.js';
import { deriveStoryImpact } from '../../src/ui/combat-impact.js';
import { standee } from '../../src/ui/battle-standees.js';

const point = (left, top) => ({ left, top, width: 0, height: 0 });
const tile = (x, y, hero = false) => ({ hero, aim: point(x, y), rect: point(0, 0) });

test('Standard winds up and holds a deep dash toward the aim centroid', () => {
  const { at, attack, recoils } = stageStrike(tile(20, 50, true), [tile(60, 20), tile(80, 80)], 0);
  assert.equal(at, 135);
  assert.deepEqual(attack.map(([time, pose]) => [time, pose.translate, pose.scale]), [
    [0, '0px 0px', '1 1'], [60, '-6px 0px', '1.05 0.95'], [135, '17px 0px', '0.96 1.04'],
    [195, '17px 0px', '0.96 1.04'], [375, '0px 0px', '1 1'],
  ]);
  for (const recoil of recoils) {
    assert.deepEqual(recoil.map(([time]) => time), [134, 135, 195, 300]);
    assert.deepEqual(recoil[1][1], recoil[2][1]);
    assert.equal(recoil[1][1].scale, '0.93 1.06');
    assert.ok(Math.abs(Math.hypot(...recoil[1][1].translate.split(' ').map(parseFloat)) - 9) < 1e-12);
  }
  assert.ok(parseFloat(recoils[0][1][1].translate.split(' ')[1]) < 0);
  assert.ok(parseFloat(recoils[1][1][1].translate.split(' ')[1]) > 0);
  for (const [hero, cap, fraction] of [[true, 36, .34], [false, 26, .30]]) {
    for (const distance of [2, 600]) {
      const strike = stageStrike(tile(0, 0, hero), [tile(distance, 0)], 0, 'standard');
      assert.equal(parseFloat(strike.attack[2][1].translate), Math.min(cap, fraction * distance));
    }
  }
});

test('Standard staggers enemy starts by 260ms and hero recoil segments stay disjoint', () => {
  const turns = [0, 1, 2].map(index => stageStrike(tile(70, 50), [tile(10, 50, true)], index * stageStagger('standard')));
  assert.deepEqual(turns.map(strike => strike.at), [135, 395, 655]);
  assert.deepEqual(turns.map(strike => strike.recoils[0].map(([time]) => time)), [
    [134, 135, 195, 300], [394, 395, 455, 560], [654, 655, 715, 820],
  ]);
});

test('Fast uses simultaneous micro-lunges with no windup or contact hold', () => {
  assert.equal(stageStagger('fast'), 0);
  for (const [hero, distance] of [[true, 7], [false, 5]]) {
    const { at, attack, recoils } = stageStrike(tile(10, 10, hero), [tile(100, 10)], 0, 'fast');
    assert.equal(at, 32);
    assert.deepEqual(attack.map(([time, pose]) => [time, pose.translate, pose.scale]), [
      [0, '0px 0px', '1 1'], [32, `${distance}px 0px`, '0.99 1.01'], [95, '0px 0px', '1 1'],
    ]);
    assert.deepEqual(recoils[0].map(([time, pose]) => [time, pose.translate, pose.scale]), [
      [31, '0px 0px', '1 1'], [32, '3px 0px', '0.97 1.02'], [100, '0px 0px', '1 1'],
    ]);
  }
});

test('standee keeps a single inline style with both SVG and WebP feet coordinates', () => {
  const [opening] = standee({}, 'warrior').split('>');
  assert.equal(opening.match(/ style=/g).length, 1);
  assert.match(opening, /style="--webp-feet-x:44\.1318%;--webp-feet-y:96\.875%;--breath-y:93%"/);
});

function stage(t, pace = 'standard') {
  const timeline = { currentTime: 1000 };
  const animations = [];
  const calls = [];
  let callback;
  class Node {
    children = [];
    dataset = {};
    isConnected = true;
    style = { setProperty(k, v) { this[k] = v; }, getPropertyValue(k) { return this[k]; } };
    offsetWidth = 50;
    constructor(text = '') { this.firstChild = this.lastChild = { nodeValue: text }; }
    get textContent() { return this.lastChild.nodeValue + this.children.map(c => c.textContent).join(''); }
    set textContent(text) { this.lastChild.nodeValue = text; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 350, height: 320, right: 350, bottom: 320 }; }
    querySelector(key) { return this[key]; }
    querySelectorAll(key) { return this[key] ?? []; }
    matches(key) { return key === '.hero' && this.dataset.targetId === 'player'; }
    closest() { return this; }
    setAttribute(key, value) { this[key] = value; }
    toggleAttribute() {}
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren() { this.children = []; }
    remove() { this.isConnected = false; }
    animate(frames, options) {
      const handle = { node: this, frames, options, cancel() { this.cancelled = true; } };
      animations.push(handle);
      return handle;
    }
  }
  const root = new Node();
  const doc = Object.assign(new EventTarget(), { timeline, createElement: () => new Node(),
    createElementNS: () => new Node(), documentElement: { lang: 'en' } });
  const media = new EventTarget();
  const win = { matchMedia: () => media, requestAnimationFrame(fn) { callback = fn; return 1; },
    cancelAnimationFrame() { callback = null; } };
  t.after(() => impacts.clear());
  for (const [key, value] of Object.entries({ document: doc, window: win })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    globalThis[key] = value;
    t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
  }
  const field = root['.battlefield'] = Object.assign(new Node(), { clientWidth: 350, clientHeight: 320, clientTop: 0, clientLeft: 0 });
  function draw(hp, block, hero = false) {
    const button = new Node();
    button.dataset.targetId = hero ? 'player' : 'enemy-1';
    const health = button['.vitals > span:first-child'] = new Node('♥ ' + hp + '/80');
    const shield = button['.vitals .shield'] = new Node(' ' + block);
    const bar = button['.hp-bar'] = new Node();
    bar.style.setProperty('--hp', hp / 80 * 100 + '%');
    button['.standee'] = new Node();
    const face = button['.actor-face'] = new Node();
    field['.actor'] = [button];
    return { button, health, shield, bar, face, values: () => [health.textContent, shield.textContent, bar.style['--hp']] };
  }
  const audio = { play(...args) { calls.push(args); } };
  const impacts = mountCombatImpact(root, { getPace: () => pace, audio });
  function advance(ms) { timeline.currentTime = 1000 + ms; callback?.(); }
  return { ...impacts, root, doc, media, advance, draw, calls, animations, audio, host: root.children[0] };
}

const twinPlan = (pace, reduced) => deriveStoryImpact({ pace, reduced, event: { action: { type: 'PLAY_CARD' } },
  evidence: { verified: true, contacts: [33, 29].map((hp0, ordinal) => ({ ordinal, hp0, hp1: hp0 - 4, raw: 4,
    sourceId: 'player', targetId: 'enemy-1', kind: 'attack', hpLoss: 4, blocked: 0, b0: 0, b1: 0 })) } });

for (const pace of ['standard', 'fast']) test(pace + ' one clock steps HP, two tracks and all sound anchors', t => {
  const fx = stage(t, pace);
  const [one, two, home] = pace === 'fast' ? [32, 74, 95] : [135, 235, 375];
  fx.draw(33, 0);
  const old = fx.capture();
  const live = fx.draw(25, 0);
  const { signal } = new AbortController();
  fx.play(null, old, null, 'enemy-1', { plan: twinPlan(pace), signal });
  assert.deepEqual(fx.calls.map(([id, opts]) => [id, opts.delayMs, opts.signal === signal]),
    [['combat.play', 0, true], ['combat.cut1', one, true], ['combat.cut2', two, true]]);
  fx.advance(one - 1);
  assert.deepEqual(live.values(), ['♥ 33/80', ' 0', '41.25%']);
  fx.advance(one);
  assert.deepEqual(live.values(), ['♥ 29/80', ' 0', '36.25%']);
  assert.deepEqual(live.bar.dataset, { impactMs: String(one), impactOrdinal: '0' });
  fx.advance(two);
  assert.deepEqual(live.values(), ['♥ 25/80', ' 0', '31.25%']);
  assert.deepEqual(live.bar.dataset, { impactMs: String(two), impactOrdinal: '1' });
  const floats = fx.host.children.filter(n => n.dataset.impactKind === 'attack');
  assert.deepEqual(floats.map(n => n.textContent), ['−4', '−4']);
  for (const pill of floats) assert.match(pill.style.fontSize, /^1[4-6]px$/);
  assert.notEqual(floats[0].style.top, floats[1].style.top);
  assert.ok(fx.host.children.every(n => n['aria-hidden'] === 'true' && n.style.pointerEvents === 'none'));
  assert.ok(fx.animations.every(a => a.startTime === 1000 && a.node !== live.button &&
    a.options.duration + a.options.delay <= home));
  fx.advance(home);
  assert.deepEqual(live.bar.dataset, {});
  fx.advance(460);
  assert.equal(fx.host.children.length, 0);
  assert.equal(fx.calls.length, 3);
});

for (const reason of ['abort', 'clear', 'hidden', 'removed', 'exception']) test(reason + ' snaps to committed state', t => {
  const fx = stage(t);
  fx.draw(33, 0);
  const old = fx.capture();
  const live = fx.draw(25, 0);
  const controller = new AbortController();
  fx.play(null, old, null, null, { plan: twinPlan(), signal: controller.signal });
  fx.advance(135);
  assert.equal(live.health.textContent, '♥ 29/80');
  if (reason === 'abort') controller.abort();
  if (reason === 'clear') fx.clear();
  if (reason === 'hidden') {
    fx.doc.hidden = true;
    fx.doc.dispatchEvent(new Event('visibilitychange'));
  }
  if (reason === 'removed') { live.button.isConnected = false; fx.advance(136); }
  if (reason === 'exception') { fx.doc.createElement = () => { throw Error('lost stage'); }; fx.advance(235); }
  assert.deepEqual(live.values(), ['♥ 25/80', ' 0', '31.25%']);
  assert.deepEqual(live.bar.dataset, {});
  assert.ok(fx.animations.every(a => a.cancelled));
  assert.equal(fx.host.children.length, 0);
  fx.advance(250);
  assert.equal(fx.host.children.length, 0);
});

test('full block persists at contact then restores the next turn block even if audio throws', t => {
  const fx = stage(t);
  fx.audio.play = () => { throw Error('denied'); };
  fx.draw(70, 7, true);
  const old = fx.capture();
  const live = fx.draw(70, 0, true);
  const plan = deriveStoryImpact({ event: { action: { type: 'END_TURN' } }, evidence: { contacts: [
    { kind: 'attack', ordinal: 0, sourceId: 'enemy-1', targetId: 'player', hp0: 70, hp1: 70,
      raw: 6, blocked: 6, hpLoss: 0, b0: 7, b1: 1 }] } });
  fx.play(null, old, null, null, { plan });
  assert.equal(live.shield.textContent, ' 7');
  fx.advance(135);
  assert.deepEqual(live.values(), ['♥ 70/80', ' 1', '87.5%']);
  fx.clear();
  assert.equal(live.shield.textContent, ' 0');
});

test('late clock skips both expired flashes without rescheduling audio', t => {
  const fx = stage(t);
  fx.draw(33, 0);
  const old = fx.capture();
  const live = fx.draw(25, 0);
  fx.play(null, old, null, null, { plan: twinPlan() });
  fx.advance(350);
  assert.equal(live.health.textContent, '♥ 25/80');
  assert.equal(live.bar.dataset.impactOrdinal, '1');
  assert.equal(fx.animations.length, 0);
  assert.equal(fx.calls.length, 3);
});

test('legacy play bypasses story audio and holds, reduced and missing WAAPI leave true values', t => {
  const fx = stage(t);
  fx.draw(33, 0);
  const old = fx.capture();
  const live = fx.draw(25, 0);
  fx.play({ pills: [], lunges: [], pulses: [], fallen: [] }, old, null, 'enemy-1');
  assert.equal(fx.calls.length, 0);
  assert.equal(live.health.textContent, '♥ 25/80');
  fx.host.animate = null;
  fx.play(null, old, null, null, { plan: twinPlan() });
  assert.equal(live.health.textContent, '♥ 25/80');
  fx.media.matches = true;
  fx.play(null, old, null, null, { plan: twinPlan('fast', true) });
  assert.equal(fx.calls.at(-1)[0], 'confirm');
  assert.equal(fx.animations.length, 0);
  assert.equal(fx.host.children[0].textContent, '2 hits−8 HP');
  fx.clear();
  assert.equal(fx.host.children.length, 0);
});

const horn = { id: 'horn-vigil', enemyInstanceId: 'enemy-1' };
const inject = { operation: 'inject', source: horn, cardId: 'doubt', cardInstanceId: 'temp-1', pile: 'discardPile' };
const hornPlan = (contacts, cues, pace, reduced) => deriveStoryImpact({ event: { action: { type: 'END_TURN' } },
  evidence: { contacts, cues, verified: true }, pace, reduced });

for (const [pace, start, land] of [['standard', 70, 270], ['fast', 12, 76]]) {
  test(pace + ' Doubt flight seeks past a late first frame and cannot snap back on landing', t => {
    const fx = stage(t, pace);
    const before = fx.draw(40, 0);
    before.face.getBoundingClientRect = () => ({ left: 30, top: 270, width: 40, height: 40 });
    fx.root['[data-control="discardPile"]'] = before.face;
    const old = fx.capture();
    assert.deepEqual(old.discardCenter, [50, 290]);
    fx.draw(40, 0);
    fx.play(null, old, null, null, { plan: hornPlan([], [inject], pace) });
    fx.advance(start - 1);
    assert.equal(fx.animations.length, 0);
    fx.advance(start + 8);
    const flight = fx.animations[0];
    assert.deepEqual(flight.options, { duration: land - start, delay: 0, fill: 'both' });
    assert.equal(flight.startTime, 1000 + start);
    assert.equal(flight.startTime + flight.options.duration, 1000 + land);
    assert.equal(flight.frames[0].translate, '0px 0px');
    assert.equal(flight.frames[1].translate, '-16.5px 27px');
    assert.equal(flight.frames.at(-1).translate, '-125px 130px');
    assert.equal(fx.host.children.find(n => n.dataset.impactKind === 'route').textContent, 'Doubt → Discard');
    fx.advance(land - 1);
    assert.equal(flight.node.isConnected, true);
    // Exercise both callback orders, including a delayed WAAPI finish event.
    if (pace === 'standard') {
      flight.onfinish();
      assert.equal(flight.node.isConnected, false);
    }
    fx.advance(land);
    assert.equal(flight.node.isConnected, false);
    assert.equal(fx.host.children.at(-1).dataset.impactKind, 'land');
    if (pace === 'fast') flight.onfinish();
  });
}

test('reduced Doubt shows the static route without a flight node', t => {
  const fx = stage(t);
  fx.root['[data-control="discardPile"]'] = fx.draw(40, 0).face;
  fx.play(null, fx.capture(), null, null, { plan: hornPlan([], [inject], 'standard', true) });
  assert.deepEqual(fx.host.children.map(n => n.dataset.impactKind), ['route']);
  assert.equal(fx.host.children[0].textContent, 'Doubt → Discard');
  assert.equal(fx.animations.length, 0);
});

test('F29 lights separate dots on the old intent without changing the new one', t => {
  const fx = stage(t);
  const field = fx.root['.battlefield'];
  function drawPair(hp, intent) {
    const enemy = fx.draw(40, 0);
    enemy.button['.intent'] = enemy.shield;
    enemy.shield.textContent = intent;
    const hero = fx.draw(hp, 0, true);
    field['.actor'].push(enemy.button);
    return { hero, enemy };
  }
  drawPair(80, 'Hit you 5×2');
  const scene = fx.capture();
  const { enemy, hero } = drawPair(70, 'Block 4');
  const plan = hornPlan([80, 75].map((hp0, ordinal) => ({ ordinal, sourceId: 'enemy-1', targetId: 'player',
    raw: 5, hp0, hp1: hp0 - 5, b0: 0, b1: 0, blocked: 0, hpLoss: 5, kind: 'attack' })), [{ source: horn }]);
  fx.play(null, scene, null, null, { plan });
  fx.advance(135);
  const bell = fx.host.children.find(n => n.dataset.impactKind === 'bell');
  assert.equal(bell.textContent, '5×2 · ●○');
  const dots = () => bell.children.map(dot => [dot.dataset.bellDot, dot.dataset.active, dot.textContent]);
  assert.equal(bell.dataset.bellIndex, '1');
  assert.deepEqual(dots(), [['1', '', '●'], ['2', undefined, '○']]);
  fx.advance(235);
  assert.equal(bell.dataset.bellIndex, '2');
  assert.deepEqual(dots(), [['1', '', '●'], ['2', '', '●']]);
  assert.equal(bell.textContent, '5×2 · ●●');
  assert.equal(enemy.shield.textContent, 'Block 4');
  assert.equal(hero.health.textContent, '♥ 70/80');
  assert.equal(fx.animations.filter(a => a.node === hero.face).length, 1);
  assert.equal(fx.animations.filter(a => a.node === enemy.face).length, 1);
});

test('simultaneous enemies share one fast float and step through to the last actual value', t => {
  const fx = stage(t, 'fast');
  fx.draw(80, 3, true);
  const old = fx.capture();
  const live = fx.draw(68, 0, true);
  const plan = deriveStoryImpact({ event: { action: { type: 'END_TURN' } }, pace: 'fast', evidence: { contacts: [
    { kind: 'attack', ordinal: 0, sourceId: 'enemy-1', targetId: 'player', hp0: 80, hp1: 75,
      raw: 8, blocked: 3, hpLoss: 5, b0: 3, b1: 0 },
    { kind: 'attack', ordinal: 1, sourceId: 'enemy-2', targetId: 'player', hp0: 75, hp1: 68,
      raw: 7, blocked: 0, hpLoss: 7, b0: 0, b1: 0 },
  ] } });
  fx.play(null, old, null, null, { plan });
  fx.advance(32);
  assert.deepEqual(live.values(), ['♥ 68/80', ' 0', '85%']);
  const floats = fx.host.children.filter(n => n.dataset.impactKind === 'attack');
  assert.equal(floats.length, 1);
  assert.match(floats[0].textContent, /#1\+#2 ×2 Block 3/);
  assert.equal(floats[0].children[0].textContent, '−12 HP');
});

test('terminal batches skip obstructed areas and use an inert ghost in a clear area', t => {
  const fx = stage(t);
  const actor = fx.draw(33, 0);
  const old = fx.capture();
  delete fx.root['.battlefield'];
  const selector = 'button, a, input, [role="button"]';
  fx.root[selector] = [actor.button];
  fx.play(null, old, null, null, { plan: twinPlan() });
  assert.equal(fx.host.children.length, 0);
  fx.root[selector] = [];
  fx.play(null, old, null, null, { plan: twinPlan() });
  const ghost = fx.host.children.find(n => n.dataset.impactKind === 'ghost');
  assert.equal(ghost.style.pointerEvents, 'none');
  fx.advance(135);
  assert.equal(fx.host.children.find(n => n.dataset.impactKind === 'ghost-hp').textContent, '29/80');
});
