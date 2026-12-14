import test from 'node:test';
import assert from 'node:assert/strict';
import { cupTier, pantheonCupDuel as duel } from '../../src/engine/pantheon-cup-duel.js';
import { cupRisk } from '../../src/ui/cup-risk.js';
import { cupCommands, cupReplay } from '../fixtures/pantheon-cup.js';

const drinks = { hermes: 2, dionysus: 3, heracles: 5, cupid: 4, zeus: 6, ares: 1, hecate: -2 };
const ids = Object.keys(drinks);
const marks = ['base', 'double', 'moon'];
const slots = [0, 1, 2];
const replay = (seed, actions = '') => cupReplay({ seed, commands: actions ? cupCommands(actions) : [] }).scene.view;
const locked = replay(220, 'L');

function checkFrozen(object) {
  if (object && typeof object === 'object') {
    assert.ok(Object.isFrozen(object));
    Object.values(object).forEach(checkFrozen);
  }
}

test('numeric tavern seed 0 after lock and take 0, then lock again', () => {
  const view = replay(0, 'L T0');
  assert.deepEqual([view.playerTipsy, view.playerMaxTipsy, view.keeperTipsy, view.keeperMaxTipsy], [1, 13, 6, 15]);
  assert.deepEqual(view.hand.map(c => [c.id, c.min]), [['ares', 4], ['ares', 4]]);
  const risk = cupRisk(view);
  checkFrozen(risk);
  assert.deepEqual(risk, {
    toKO: { player: 12, keeper: 9 },
    hand: [0, 1].map(slot => ({ slot, need: 3, why: 'threshold' })),
    menu: [{ id: 'cupid', value: 4 }, { id: 'zeus', value: 6 }, { id: 'hecate', value: -2 }],
    bustCount: null, mode: 'self',
  });
  assert.deepEqual(cupRisk(replay(0, 'L T0 L')), { ...risk, bustCount: 0 });
});

test('paired tavern replays stay byte-identical until a legal reveal', () => {
  for (const commands of ['', 'L']) {
    const a = replay(220, commands), b = replay(226, commands);
    assert.deepEqual(a, b);
    const before = JSON.stringify(a);
    assert.equal(JSON.stringify(cupRisk(a)), JSON.stringify(cupRisk(structuredClone(b))));
    assert.equal(JSON.stringify(a), before);
  }
  assert.deepEqual([220, 226].map(seed => replay(seed, 'L T0').last.faces.map(c => c.id)),
    [['ares', 'cupid', 'dionysus'], ['dionysus', 'ares', 'cupid']]);
});

test('only allowlisted public properties are read, even with unrelated state attached', () => {
  function guard(data, keys) {
    return new Proxy(data, {
      get(target, key) {
        assert.ok(keys.includes(key), String(key));
        return target[key];
      },
      ownKeys() { assert.fail('must not enumerate input'); },
    });
  }
  const view = guard({
    ...locked, host: {}, seed: 1, rng: {}, stock: [], nextTrial: 'seal',
    cups: locked.cups.map(c => guard(c, ['slot', 'mark', 'id', 'value'])),
    hand: locked.hand.map(c => guard(c, ['slot', 'min', 'why'])),
    choices: guard(locked.choices, ['mg-cup-take']),
  }, ['phase', 'playerTipsy', 'keeperTipsy', 'playerMaxTipsy', 'hand', 'cups', 'tray', 'choices', 'finisher']);
  assert.deepEqual(cupRisk(view), cupRisk(locked));
});

test('only an invariant total across legal takes is public', () => {
  const view = { ...locked, playerTipsy: 9 };
  assert.equal(cupRisk(view).bustCount, 1);
  const cups = view.cups.map(c => c.slot ? c : { ...c, mark: 'double' });
  assert.equal(cupRisk({ ...view, cups, playerTipsy: 8 }).bustCount, null);
  const choices = { 'mg-cup-take': ['1', '2'] };
  assert.equal(cupRisk({ ...view, choices }).bustCount, null);
  const revealed = [{ ...view.cups[0], id: 'cupid', value: 4 }, ...cups.slice(1)];
  assert.equal(cupRisk({ ...view, cups: revealed, choices }).bustCount, 0);
  for (const patch of [
    { phase: 'tray' }, { phase: 'terminal' }, { phase: 'claim' }, { choices: {} }, { tray: [] },
    { tray: ['ares', 'ares', 'cupid'] }, { cups: cups.slice(1) }, { cups: undefined },
    { playerMaxTipsy: undefined }, { finisher: 'unknown', phase: 'pick' },
    ...[{ mark: '?' }, { id: 'cupid', value: 4 }, { id: 'zeus', value: 12 }, { value: 2 },
      { id: 'ares' }, { slot: 1 }].map(change => ({ cups: [{ ...cups[0], ...change }, ...cups.slice(1)] })),
    { cups: revealed.map(c => ({ ...c, id: 'cupid', value: 4 })) },
  ]) assert.equal(cupRisk({ ...view, ...patch }).bustCount, null, JSON.stringify(patch));
});

// Build concrete worlds first, then group by what a player can see. No candidate
// matching against the projection, and no use of production values or permutations.
function worlds(tray, pattern) {
  const groups = new Map();
  for (const a of tray) for (const b of tray) for (const c of tray) {
    if (new Set([a, b, c]).size !== 3) continue;
    const faces = [a, b, c].map((id, slot) => {
      const mark = pattern[slot];
      return { slot, id, mark, value: { base: drinks[id], double: drinks[id] * 2, moon: -3 }[mark] };
    });
    // The second reveal automatically turns over the third cup.
    for (const visible of [[], [0], [1], [2], slots]) {
      const cups = faces.map(f => visible.includes(f.slot) ? f : { ...f, id: null, value: null });
      const key = JSON.stringify(cups);
      if (!groups.has(key)) groups.set(key, { cups, outcomes: [] });
      const self = faces.map(f => f.value);
      const total = self.reduce((x, y) => x + y);
      groups.get(key).outcomes.push({
        self, dionysus: self.map(v => total - v), cupid: self.map(v => Math.min(v, 0)), ares: [0, 0, 0],
      });
    }
  }
  return groups.values();
}

test('all 35 trays × 27 marks × 16 public faces × four modes × every attainable KO gap', () => {
  let checks = 0;
  for (const [i, a] of ids.entries()) for (const [j, b] of ids.entries()) for (const [k, c] of ids.entries()) {
    if (!(i < j && j < k)) continue;
    const tray = [c, a, b];
    const menu = [a, b, c].map(id => ({ id, value: drinks[id] }));
    for (const x of marks) for (const y of marks) for (const z of marks) {
      for (const { cups, outcomes } of worlds(tray, [x, y, z])) {
        const view = { ...locked, cups, tray, hand: [], playerMaxTipsy: 21 };
        assert.deepEqual(cupRisk(view).menu, menu);
        for (const mode of Object.keys(outcomes[0])) {
          view.phase = mode === 'self' ? 'play' : 'pick';
          view.finisher = mode === 'self' ? null : mode;
          for (let gap = 1; gap <= 21; gap++) {
            view.playerTipsy = 21 - gap;
            const counts = outcomes.map(o => o[mode].filter(v => v >= gap).length);
            const expected = Math.min(...counts) === Math.max(...counts) ? counts[0] : null;
            const risk = cupRisk(view);
            assert.equal(risk.mode, mode);
            if (risk.bustCount !== expected) assert.fail(JSON.stringify({ view, counts, risk }));
            checks++;
          }
        }
      }
    }
  }
  assert.equal(checks, 35 * 27 * 16 * 4 * 21);
});

// Boundary positions go through the real publicView and action resolver.
function position(changes = {}) {
  return {
    phase: 'play', round: 3, playerTipsy: 8, playerMaxTipsy: 13, keeperTipsy: 0,
    handCap: 5, hand: [], trialIds: [], free: -1, finisher: null, tax: 0,
    tray: locked.tray, cups: locked.tray.map(id => ({ id, value: drinks[id], known: true, mark: 'base' })),
    rng: () => ({ pick: options => options[0] }), ...changes,
  };
}

test('tier edges and all compatible trials preserve seal, threshold, tax, target priority', () => {
  const trials = ['reverse', 'ward', 'fog', 'toll', 'seal'];
  const sets = [[], ...trials.map(t => [t])];
  trials.forEach((a, i) => {
    for (const b of trials.slice(i + 1)) if (!(a === 'reverse' && b === 'ward')) sets.push([a, b]);
  });
  for (const xp of [0, 19, 20, 39, 40, 69, 70, 99, 100]) {
    const tier = cupTier(xp);
    for (const trialIds of sets) for (let playerTipsy = 0; playerTipsy < tier.playerMaxTipsy; playerTipsy++) {
      for (const free of [-1, 0, 1]) {
        const game = position({ ...tier, trialIds, playerTipsy, hand: ['zeus', 'ares'], free });
        const risk = cupRisk(duel.publicView(game));
        const gap = tier.playerMaxTipsy - playerTipsy;
        assert.equal(risk.toKO.player, gap);
        assert.equal(risk.bustCount, [1, 3, 4].filter(v => v >= gap).length);
        assert.deepEqual(risk.hand, [5, 4].map((min, slot) => {
          const need = Math.max(0, min + (trialIds.includes('fog') ? 2 : 0) - playerTipsy);
          const why = trialIds.includes('seal') && free !== slot ? 'seal' : need ? 'threshold' :
            trialIds.includes('toll') && gap === 1 ? 'tax' : slot === 0 ? 'no-target' : null;
          return { slot, need, why };
        }));
      }
    }
  }
});

test('Toll is paid once per card, Moon replaces double, and every finisher matches actual takes', () => {
  for (const finisher of ['ares', 'cupid', 'dionysus']) {
    let game = position({ trialIds: ['toll', 'seal'], free: 0, hand: ['heracles', 'hecate'] });
    game = duel.step(game, ['mg-cup-card', '0-0']);
    const risk = cupRisk(duel.publicView(game));
    assert.deepEqual(risk.hand, [{ slot: 0, why: 'seal', need: 0 }]);
    assert.equal(risk.toKO.player, 4);
    assert.equal(risk.bustCount, 1);

    game = position({ trialIds: ['toll'], hand: ['heracles', 'hecate', finisher, 'ares'] });
    for (const action of cupCommands('C00 C00 C0x')) game = duel.step(game, action);
    const view = duel.publicView(game);
    assert.equal(view.cups[0].value, -3);
    const after = cupRisk(view);
    assert.equal(after.toKO.player, 2);
    assert.equal(after.hand[0].why, 'no-target');
    assert.equal(after.mode, finisher);
    const resolutions = slots.map(i => duel.step({ ...game, round: 9 }, ['mg-cup-take', String(i)]));
    assert.equal(after.bustCount, resolutions.filter(g => g.playerTipsy >= 13).length);
  }
});

test('double KO counts as a bust, while round nine margin alone never does', () => {
  for (const [playerTipsy, keeperTipsy, outcome] of [
    [9, 14, 'draw'], [7, 13, 'win'], [8, 13, 'draw'], [8, 12, 'points-loss'],
  ]) {
    const game = position({ round: 9, playerTipsy, keeperTipsy });
    const before = cupRisk(duel.publicView(game));
    assert.equal(before.bustCount, playerTipsy === 9 ? 1 : 0);
    const end = duel.step(game, ['mg-cup-take', '0']);
    assert.equal(end.outcome, outcome);
    const risk = cupRisk(duel.publicView(end));
    assert.deepEqual(risk.toKO, { player: 9 - playerTipsy, keeper: 14 - keeperTipsy });
    assert.equal(risk.bustCount, null);
  }
  assert.deepEqual(cupRisk({ ...locked, playerTipsy: 17, keeperTipsy: 19 }).toKO, { player: 0, keeper: 0 });
});

test('a hidden double can stay ambiguous after a failed play and one public reveal', () => {
  const results = [['ares', 'cupid', 'dionysus'], ['cupid', 'ares', 'dionysus']].map(order => {
    let game = position({
      hand: ['heracles', 'hermes', 'hermes'],
      cups: order.map(id => ({ id, value: drinks[id], mark: 'base', known: false })),
    });
    game = duel.step(game, ['mg-cup-card', '0-0']);
    const hidden = cupRisk(duel.publicView(game));
    assert.equal(hidden.bustCount, null);
    assert.throws(() => duel.step(game, ['mg-cup-card', '0-x']), /invalidMinigameAction/);
    assert.deepEqual(cupRisk(duel.publicView(game)), hidden);
    game = duel.step(game, ['mg-cup-card', '0-2']);
    const partial = cupRisk(duel.publicView(game));
    assert.equal(partial.bustCount, null);
    game = duel.step(game, ['mg-cup-card', '0-1']);
    return { before: JSON.stringify([hidden, partial]), after: cupRisk(duel.publicView(game)).bustCount };
  });
  assert.equal(results[0].before, results[1].before);
  assert.deepEqual(results.map(r => r.after), [0, 1]);
});
