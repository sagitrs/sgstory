import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DRAG_THRESHOLD, dropStates, idleGesture, QUICK_COMMIT_THRESHOLD, stepGesture } from '../../src/ui/interaction.js';
import { placeForecast } from '../../src/ui/overlay-arrow.js';
import { buildViewModel } from '../../src/ui/viewmodel.js';
import { createRun, dispatch } from '../../src/engine/run.js';
import { tray } from '../../src/ui/components/screens.js';
import { chooseBlessing, fixtures, nodeAt, quickPack, select, skip, winQuickFight } from '../helpers.js';

test('arrow pills move sideways to clear text and return null when they must dock', () => {
  const bounds = { left: 20, right: 220, top: 100, bottom: 220 };
  const size = { width: 60, height: 20 };
  const point = { x: 120, y: 150 };
  const obstacle = { left: 115, right: 125, top: 100, bottom: 220 };
  assert.deepEqual(placeForecast(point, size, bounds, []), point);
  assert.deepEqual(placeForecast(point, size, bounds, [obstacle]), { x: 81, y: 150 });
  assert.equal(placeForecast(point, size, bounds, [bounds]), null);
  assert.equal(placeForecast(point, { width: 190, height: 20 }, bounds, []), null);
});

const cards = [
  { id: 'strike', playable: true, legalTargets: ['enemy-1', 'enemy-2'], targetMode: 'single-enemy' },
  { id: 'defend', playable: true, legalTargets: ['player'], targetMode: 'self', repeatable: true },
  { id: 'sweep', playable: true, legalTargets: ['enemy-1', 'enemy-2'], targetMode: 'all-enemies', repeatable: true },
  { id: 'focus', playable: true, legalTargets: ['player'], targetMode: 'none', repeatable: true },
  { id: 'open', playable: true, legalTargets: ['chest'], repeatable: true },
  { id: 'costly', playable: false, legalTargets: [], repeatable: true },
];
const command = (id, targetId) => ({ type: 'PLAY_CARD', cardInstanceId: id, targetId });
function controller(context = { cards }) {
  let gesture = idleGesture();
  return {
    send(type, input = {}) {
      const next = stepGesture(gesture, { type, ...input }, context);
      gesture = next.gesture;
      return next.action;
    },
    get gesture() { return gesture; },
    get highlights() { return dropStates(gesture, context); },
  };
}
const coords = (x, y, hit, pointerId = 1) => ({ x, y, pointerId, hit });
const down = (ctrl, cardId = 'strike') => ctrl.send('down', { ...coords(100, 200), cardId });

test('pointer-down and 24px upward stay pressed; pointer-up selects without a command', () => {
  const ctrl = controller();
  assert.equal(down(ctrl), null);
  assert.equal(ctrl.gesture.mode, 'pressed');
  assert.deepEqual(ctrl.highlights, {});
  ctrl.send('move', coords(100, 176));
  assert.equal(ctrl.gesture.mode, 'pressed');
  assert.equal(ctrl.send('up', coords(100, 176)), null);
  assert.deepEqual(ctrl.gesture, { mode: 'idle', selectedId: 'strike' });
  assert.deepEqual(ctrl.highlights, { 'enemy-1': 'valid', 'enemy-2': 'valid' });
});

test('upward movement beyond 24px starts drag; legal hover arms; release dispatches once', () => {
  const ctrl = controller();
  down(ctrl);
  assert.equal(ctrl.send('move', coords(95, 175, 'player')), null);
  assert.equal(ctrl.gesture.mode, 'dragging');
  assert.deepEqual(ctrl.highlights, { 'enemy-1': 'valid', 'enemy-2': 'valid' });
  assert.equal(ctrl.send('move', coords(92, 132, 'enemy-1')), null);
  assert.deepEqual(ctrl.highlights, { 'enemy-1': 'active', 'enemy-2': 'valid' });
  ctrl.send('move', coords(94, 127));
  assert.equal(ctrl.highlights['enemy-1'], 'valid');
  assert.deepEqual(ctrl.send('up', coords(85, 120, 'enemy-2')), command('strike', 'enemy-2'));
  assert.deepEqual(ctrl.gesture, idleGesture());
  assert.equal(ctrl.send('up', coords(85, 120, 'enemy-2')), null);
});

test('releasing a captured card over Settings cannot quick-commit', () => {
  const card = { id: 'card-1', playable: true, legalTargets: ['player'], targetMode: 'self' };
  const context = { cards: [card] };
  const down = stepGesture(idleGesture(), { type: 'down', cardId: card.id, pointerId: 1, x: 100, y: 200 }, context);
  const move = stepGesture(down.gesture, { type: 'move', pointerId: 1, x: 100, y: 80, overSettings: true }, context);
  assert.equal(move.gesture.armed, false);
  const release = stepGesture(move.gesture, { type: 'up', pointerId: 1, x: 100, y: 80, overSettings: true }, context);
  assert.deepEqual(release, { gesture: idleGesture(), action: null });
});

test('quick commit arms at exactly 56px; pull-back, pointercancel and Escape clear it', () => {
  assert.equal(DRAG_THRESHOLD, 24);
  assert.equal(QUICK_COMMIT_THRESHOLD, 56);
  const solo = { ...cards[0], legalTargets: ['enemy-1'] };
  for (const card of [solo, ...cards.slice(1, 5), { ...cards[2], legalTargets: ['enemy-1'] }]) {
    const [first] = card.legalTargets;
    const resultTarget = ['none', 'all-enemies'].includes(card.targetMode) ? null : first;
    const ctrl = controller({ cards: [card] });
    const moveTo = (rise, hit) => ctrl.send('move', coords(100, 200 - rise, hit));
    const releaseAt = (rise, hit) => ctrl.send('up', coords(100, 200 - rise, hit));
    const start = () => down(ctrl, card.id);
    const checkTargets = state => Object.fromEntries(card.legalTargets.map(id => [id, state]));

    start();
    moveTo(55);
    assert.equal(ctrl.gesture.mode, 'dragging');
    assert.equal(ctrl.gesture.activeId, null);
    assert.equal(ctrl.gesture.armed, false);
    assert.deepEqual(ctrl.highlights, checkTargets('valid'));
    assert.equal(releaseAt(55), null);

    start();
    moveTo(56);
    assert.equal(ctrl.gesture.activeId, first);
    assert.equal(ctrl.gesture.armed, true);
    assert.deepEqual(ctrl.highlights, checkTargets('active'));
    assert.deepEqual(releaseAt(56), command(card.id, resultTarget));
    assert.deepEqual(ctrl.gesture, idleGesture());

    start();
    moveTo(70);
    moveTo(55);
    assert.equal(ctrl.gesture.activeId, null);
    assert.equal(ctrl.gesture.armed, false);
    assert.deepEqual(ctrl.highlights, checkTargets('valid'));
    assert.equal(releaseAt(55), null);
    assert.deepEqual(ctrl.gesture, idleGesture());

    // A release without an intervening move event still uses final geometry.
    start();
    moveTo(56);
    assert.equal(releaseAt(55), null);
    start();
    moveTo(55);
    assert.deepEqual(releaseAt(56), command(card.id, resultTarget));

    for (const input of ['cancel', 'clear']) {
      start();
      moveTo(70);
      assert.equal(ctrl.gesture.armed, true);
      assert.equal(ctrl.send(input, { pointerId: 1 }), null);
      assert.deepEqual(ctrl.gesture, idleGesture());
      assert.equal(releaseAt(70), null);
    }

    start();
    const hit = card.legalTargets.at(-1);
    moveTo(10, hit);
    assert.equal(ctrl.gesture.activeId, hit);
    assert.equal(ctrl.gesture.armed, true);
    assert.deepEqual(releaseAt(10, hit), command(card.id, resultTarget));
  }
});

test('ambiguous attack or map advance never arms by distance alone', () => {
  for (const card of [cards[0], { id: 'advance', playable: true, legalTargets: ['node-a', 'node-b'] }]) {
    const ctrl = controller({ cards: [card], directNodes: card.id === 'advance' ? card.legalTargets : [] });
    for (const rise of [56, 120, 200]) {
      down(ctrl, card.id);
      const offTarget = coords(100, 200 - rise);
      ctrl.send('move', offTarget);
      assert.equal(ctrl.gesture.mode, 'dragging');
      assert.equal(ctrl.gesture.armed, false);
      assert.equal(ctrl.gesture.activeId, null);
      assert.equal(ctrl.send('up', offTarget), null);
      assert.deepEqual(ctrl.gesture, idleGesture());
    }
    down(ctrl, card.id);
    const hit = card.legalTargets[1];
    ctrl.send('move', coords(100, 160, hit));
    assert.equal(ctrl.gesture.armed, true);
    assert.deepEqual(ctrl.highlights, { [card.legalTargets[0]]: 'valid', [hit]: 'active' });
    assert.deepEqual(ctrl.send('up', coords(100, 160, hit)), command(card.id, hit));
  }
});

test('outside or illegal release cancels even after active hover; pointercancel clears selection too', () => {
  for (const hit of [null, 'player']) {
    const ctrl = controller();
    ctrl.send('tap-card', { cardId: 'strike' });
    down(ctrl);
    ctrl.send('move', coords(100, 100, 'enemy-1'));
    assert.equal(ctrl.send('up', coords(100, 90, hit)), null);
    assert.deepEqual(ctrl.gesture, idleGesture());
    assert.deepEqual(ctrl.highlights, {});
  }
  for (const didDrag of [false, true]) {
    const ctrl = controller();
    ctrl.send('tap-card', { cardId: 'strike' });
    down(ctrl);
    if (didDrag) ctrl.send('move', coords(100, 130, 'enemy-1'));
    assert.equal(ctrl.send('cancel', { pointerId: 1 }), null);
    assert.deepEqual(ctrl.gesture, idleGesture());
    assert.equal(ctrl.send('up', coords(100, 100, 'enemy-1')), null);
  }
});

test('sideways/downward swipes and other pointers cannot commit', () => {
  for (const swipe of [coords(130, 200), coords(100, 240)]) {
    const ctrl = controller();
    down(ctrl);
    ctrl.send('move', swipe);
    assert.equal(ctrl.gesture.mode, 'pressed');
    assert.equal(ctrl.send('up', coords(100, 200)), null);
    assert.deepEqual(ctrl.gesture, idleGesture());
  }
  const ctrl = controller();
  down(ctrl);
  for (const type of ['move', 'up', 'cancel']) {
    assert.equal(ctrl.send(type, coords(100, 145, 'enemy-1', 2)), null);
    assert.equal(ctrl.gesture.mode, 'pressed');
  }
  assert.deepEqual(ctrl.send('up', coords(100, 145, 'enemy-1')), command('strike', 'enemy-1'));
});

test('tap-tap uses the same targeted command; same single-enemy card still needs a target', () => {
  const ctrl = controller();
  for (let i = 0; i < 2; i++) {
    assert.equal(ctrl.send('tap-card', { cardId: 'strike' }), null);
    assert.equal(ctrl.gesture.selectedId, 'strike');
  }
  assert.deepEqual(ctrl.send('tap-target', { targetId: 'enemy-1' }), command('strike', 'enemy-1'));
  assert.deepEqual(ctrl.gesture, idleGesture());
  ctrl.send('tap-card', { cardId: 'strike' });
  ctrl.send('clear');
  assert.deepEqual(ctrl.gesture, idleGesture());
  ctrl.send('tap-card', { cardId: 'strike' });
  assert.equal(ctrl.send('tap-target', { targetId: 'player' }), null);
  assert.deepEqual(ctrl.gesture, idleGesture());
});

test('second tap shortcuts self, all-enemies, untargeted and single-target actions', () => {
  for (const [id, target] of [['defend', 'player'], ['sweep', null], ['focus', null], ['open', 'chest']]) {
    const ctrl = controller();
    down(ctrl, id);
    assert.equal(ctrl.send('up', coords(100, 200)), null);
    down(ctrl, id);
    assert.deepEqual(ctrl.send('up', coords(100, 200)), command(id, target));
    assert.deepEqual(ctrl.gesture, idleGesture());
  }
  const ctrl = controller();
  down(ctrl, 'focus');
  assert.deepEqual(ctrl.send('up', coords(100, 100, 'player')), command('focus', null));
});

test('unplayable card can be inspected but cannot drag or repeat-play', () => {
  const ctrl = controller();
  down(ctrl, 'costly');
  ctrl.send('move', coords(100, 100, 'player'));
  assert.equal(ctrl.gesture.mode, 'pressed');
  assert.equal(ctrl.send('up', coords(100, 100, 'player')), null);
  ctrl.send('tap-card', { cardId: 'costly' });
  assert.equal(ctrl.gesture.selectedId, 'costly');
  assert.deepEqual(ctrl.highlights, {});
  assert.equal(ctrl.send('tap-card', { cardId: 'costly' }), null);
});

test('a curse is visible on the first removal page and targets the Pedestal, despite its combat cost', () => {
  const registry = fixtures(quickPack(21, pack => { pack.topology.slots.event = ['borrowed-mold']; }));
  const map = chooseBlessing(select(createRun({ registry }), 'portal-f21'), 'stoked-hearth');
  const afterFight = skip(winQuickFight(select(map, nodeAt(map, 1, 'combat'))));
  const event = select(afterFight, nodeAt(afterFight, 2, 'event'));
  const cursed = dispatch(event, { type: 'CHOOSE_EVENT', choiceId: 'take-the-shackle' });
  const curse = cursed.deck.at(-1);
  const shop = select(cursed, nodeAt(cursed, 3, 'shop'));
  const removing = dispatch(shop, { type: 'REMOVE_CARD' });
  const vm = buildViewModel(removing);
  assert.match(tray(vm, 0), new RegExp(`data-card-id="${curse.id}".*data-card-type="curse"`));
  const ctrl = controller({ cards: vm.cards });
  ctrl.send('tap-card', { cardId: curse.id });
  const action = ctrl.send('tap-target', { targetId: 'pedestal' });
  assert.deepEqual(action, command(curse.id, 'pedestal'));
  assert.ok(!dispatch(removing, action).deck.some(card => card.id === curse.id));
});

test('either embark card supports tap-target, drag and a 56px quick flick', () => {
  const base = createRun();
  const vm = buildViewModel(base);
  const targetId = vm.targets[0].id;
  const context = { cards: vm.cards, directNodes: [] };
  for (const heroId of ['warrior', 'rogue']) {
    const cardId = `embark-${heroId}`;
    const tap = controller(context);
    assert.equal(tap.send('tap-target', { targetId }), null);
    assert.equal(tap.send('tap-card', { cardId }), null);
    assert.equal(tap.gesture.selectedId, cardId);
    const actions = [tap.send('tap-target', { targetId })];
    for (const hit of [targetId, undefined]) {
      const drag = controller(context);
      down(drag, cardId);
      drag.send('move', coords(100, 144, hit));
      assert.equal(drag.gesture.activeId, targetId);
      actions.push(drag.send('up', coords(100, 144, hit)));
    }
    for (const action of actions) {
      assert.deepEqual(action, command(cardId, targetId));
      assert.equal(dispatch(base, action).heroId, heroId);
    }
  }
});

test('reachable map tap and Advance drop send distinct commands to the same engine transition', () => {
  const blessing = dispatch(createRun(), command('embark-warrior', 'portal-f21'));
  const map = dispatch(blessing, command('warm-anvil', 'altar'));
  const vm = buildViewModel(map);
  const context = { cards: vm.cards, directNodes: vm.targets.map(target => target.id) };
  const tap = controller(context);
  const drag = controller(context);
  const [nodeId] = context.directNodes;
  assert.equal(tap.send('tap-target', { targetId: map.currentNodeId }), null);
  tap.send('tap-card', { cardId: 'advance' });
  assert.equal(tap.send('tap-card', { cardId: 'advance' }), null);
  const direct = tap.send('tap-target', { targetId: nodeId });
  assert.deepEqual(direct, { type: 'SELECT_NODE', nodeId });
  down(drag, 'advance');
  drag.send('move', coords(100, 100, nodeId));
  const drop = drag.send('up', coords(100, 100, nodeId));
  assert.deepEqual(drop, command('advance', nodeId));
  assert.deepEqual(dispatch(map, direct), dispatch(map, drop));
});


test('dragging a null-cost card signals rejection once, inspects it, and never arms a drop', () => {
  const context = { cards: [{ id: 'burn', cost: null, type: 'status', playable: false, legalTargets: [] }] };
  const start = stepGesture(idleGesture(), { type: 'down', cardId: 'burn', ...coords(100, 200) }, context).gesture;
  assert.equal(stepGesture(start, { type: 'move', ...coords(100, 200 - DRAG_THRESHOLD) }, context).rejectedId, undefined);
  const reject = stepGesture(start, { type: 'move', ...coords(100, 150, 'player') }, context);
  assert.equal(reject.rejectedId, 'burn');
  assert.equal(reject.gesture.mode, 'rejected');
  assert.equal(reject.gesture.selectedId, 'burn');
  assert.deepEqual(dropStates(reject.gesture, context), {});
  assert.equal(stepGesture(reject.gesture, { type: 'move', ...coords(100, 120) }, context).rejectedId, undefined);
  const release = stepGesture(reject.gesture, { type: 'up', ...coords(100, 120) }, context);
  assert.deepEqual(release, { gesture: { ...idleGesture(), selectedId: 'burn' }, action: null });
  assert.equal(stepGesture(start, { type: 'up', ...coords(100, 120) }, context).rejectedId, 'burn');
});
