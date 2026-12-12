import test from 'node:test';
import assert from 'node:assert/strict';
import { cupPrize, KILN_CUP_DUEL, kilnCupDuel } from '../../src/engine/kiln-cup-duel.js';
import { CUP_XP, cupTier, KILN_CUP_DUEL_V2 as id, pantheonCupDuel as kernel,
  PANTHEON_PAIRS as pairs, PANTHEON_TRIALS as trials, validCupCommand } from '../../src/engine/pantheon-cup-duel.js';
import { allowsMinigameAction, MINIGAMES, minigameArity, minigameRng, openMinigame, playMinigame } from '../../src/engine/minigames.js';
import { MINIGAME_PRINTINGS, minigamePrinting, LEGACY_CUP_PRINTING, PANTHEON_CUP_PRINTING } from '../../src/worlds/minigame-printings.js';
import { claim, cupCommands, cupContext, cupReplay, double, printedDouble, read, resultRounds, resultXP,
  trial, trialSeeds, trialXP } from '../fixtures/pantheon-cup.js';

const { publicView: view, allows, step, settle } = kernel;
const names = indices => indices.map(i => pairs[i].id);
const [lock, reroll, take] = cupCommands('L R T0');
const forfeit = ['mg-forfeit'], gold = ['mg-claim', 'gold'];
const play = (game, prefix) => cupCommands(prefix).reduce(step, game);
function deal(options = {}, factory) {
  const context = cupContext({ seed: 0, ...options });
  return kernel.deal({ ...context, rng: factory ?? (purpose => minigameRng(id, context, purpose)) });
}

// Construct boundary positions in the private kernel. Host fixtures below use only public actions.
function position(hand, tray = [0, 1, 2], changes = {}) {
  return { ...deal(), phase: 'play', round: 2, playerTipsy: 7, hand: names(hand), tray: names(tray),
    cups: tray.map(i => ({ id: pairs[i].id, value: pairs[i].value, mark: 'base', known: false })), ...changes };
}
function reject(game, action) {
  const before = JSON.stringify(game);
  assert.equal(allows(view(game), action), false);
  assert.throws(() => step(game, action), /invalidMinigameAction/);
  assert.equal(JSON.stringify(game), before);
}

test('v2 resolves privately alongside v1 with exactly four new arities', () => {
  assert.equal(MINIGAMES[KILN_CUP_DUEL], kilnCupDuel);
  assert.equal(MINIGAMES[id], kernel);
  assert.equal(minigamePrinting(LEGACY_CUP_PRINTING), MINIGAME_PRINTINGS[1]);
  assert(!MINIGAME_PRINTINGS.some(p => p.gameId === id));
  const printing = minigamePrinting(PANTHEON_CUP_PRINTING);
  assert.equal(printing.gameId, id);
  assert.equal(printing.source, MINIGAME_PRINTINGS[1].source);
  for (const key of ['id', 'faceId', 'definitionRef']) assert.equal(printing[key], 'minigame/kiln-cup-duel/v2');
  assert.deepEqual(kernel.actions, { 'mg-cup-reroll': 1, 'mg-cup-lock': 1, 'mg-cup-card': 2, 'mg-cup-take': 2 });
  for (const [verb, length] of Object.entries(kernel.actions)) assert.equal(minigameArity[verb], length);
  assert.deepEqual(pairs.map(p => [p.id, p.value, p.min]), [
    ['hermes', 2, 1], ['dionysus', 3, 3], ['heracles', 5, 4], ['cupid', 4, 6],
    ['zeus', 6, 5], ['ares', 1, 4], ['hecate', -2, 2],
  ]);
});

test('all seven openings are blind at all five tiers, reroll once before lock only', () => {
  for (const xp of [-1, 101, 1.2, null, '0', NaN]) assert.throws(() => cupTier(xp));
  for (const [level, xpStart] of CUP_XP.entries()) {
    const nextXP = CUP_XP[level + 1] ?? null;
    const tier = { level, nextXP, playerMaxTipsy: 13 + 2 * level, handCap: [3, 3, 4, 4, 5][level] };
    assert.deepEqual(cupTier(xpStart), tier);
    assert.deepEqual(cupTier(nextXP ? nextXP - 1 : 100), tier);
    const openings = new Set();
    for (let seed = 0; seed < 100 && openings.size < 7; seed++) {
      const first = deal({ xpStart, seed });
      openings.add(first.hand[0]);
      assert.deepEqual(view(first).cups, []);
      const second = step(first, reroll);
      assert(!first.rerolled && second.rerolled);
      assert.deepEqual(first.hand, second.hand);
      reject(second, reroll);
      for (const tray of [first, second]) {
        const game = step(tray, lock);
        reject(game, reroll);
        reject(game, lock);
        assert.equal(new Set(game.tray).size, 3);
        assert.deepEqual(view(game).tray, tray.tray);
        assert.equal(view(game).hand[0].why, 'threshold');
        assert.deepEqual(view(game).choices, { 'mg-cup-take': ['0', '1', '2'] });
      }
    }
    assert.equal(openings.size, 7);
  }
});

test('all six hidden orders give identical views, legal targets and marks at each position', () => {
  const game = position([0, 2, 6]);
  for (const order of ['012', '021', '102', '120', '201', '210']) {
    const variant = { ...game, cups: [...order].map(i => game.cups[i]) };
    assert.deepEqual(view(variant), view(game));
    for (const i of [0, 1, 2]) {
      const doubled = play(variant, 'C1' + i);
      assert.deepEqual(view(doubled), view(play(game, 'C1' + i)));
      const moon = play(doubled, 'C1' + i);
      assert.deepEqual(view(moon).cups[i], { slot: i, id: null, value: null, mark: 'moon' });
      const revealed = play(moon, 'C0' + i);
      assert.equal(view(revealed).cups[i].id, variant.cups[i].id);
      assert.equal(view(revealed).cups[i].value, -3);
      const { last } = play(moon, 'T' + i);
      assert.deepEqual(last.received, [variant.cups[i].id]);
      assert.notEqual(last.opponent, i);
    }
  }
});

test('Judgement deduces the last unknown, World sorts marks stably and never auto-sorts later', () => {
  const first = play(position([0, 0, 4]), 'C00');
  reject(first, ['mg-cup-card', '0-0']);
  const seen = play(first, 'C01');
  assert.deepEqual(view(seen).cups.map(c => c.id), seen.tray);
  assert.equal(view(seen).hand[0].why, 'no-target');
  const sorted = play(position([2, 4, 2], [0, 3, 1]), 'C00 C0x');
  assert.deepEqual(view(sorted).cups.map(c => [c.id, c.value, c.mark]),
    [['dionysus', 3, 'base'], ['hermes', 4, 'double'], ['cupid', 4, 'base']]);
  reject(sorted, ['mg-cup-card', '0-1']);
  assert.deepEqual(view(play(sorted, 'C00')).cups.map(c => c.value), [6, 4, 4]);
  const negative = play(position([2, 4, 6], [6, 4, 0]), 'C00 C0x');
  assert.equal(view(negative).cups[0].value, -4);
  assert.equal(view(play(negative, 'C00')).cups[0].value, -3);
  const fixed = play(position([6, 6, 2], [4, 6, 1]), 'C00');
  for (const target of ['0-0', '1-0']) reject(fixed, ['mg-cup-card', target]);
  assert.deepEqual(step(fixed, take).last.received, ['zeus']);
});

test('finishers are exclusive, double sums before clamping and FIFO follows final slot order', () => {
  const pick = play(position([1, 3, 5], [6, 4, 0]), 'C0x');
  assert.equal(pick.phase, 'pick');
  reject(pick, ['mg-cup-card', '0-x']);
  const next = play(pick, 'T2');
  assert.deepEqual(next.last.mine, [0, 1]);
  assert.equal(next.last.opponent, 2);
  assert.deepEqual(next.last.discarded, ['cupid']);
  assert.deepEqual(next.hand, names([5, 6, 4]));
  const cold = play(position([2, 1], [6, 5, 1], { playerTipsy: 4 }), 'C00 C0x T2');
  assert.equal(cold.playerTipsy, 1);
  const combined = play(position([1], [4, 6, 1], { playerTipsy: 8 }), 'C0x T2');
  assert.equal(combined.playerTipsy, 12);
  assert.equal(combined.outcome, null);
  const smash = play(position([5]), 'C0x T1');
  assert.deepEqual(smash.hand, []);
  assert.deepEqual(smash.last.received, []);
  assert.equal(smash.last.smashed, 1);
  assert.notEqual(smash.last.opponent, 1);
  assert.equal(smash.playerTipsy, 7);
});

test('Lovers adds only positive transfers after Reverse, before clamping', () => {
  for (const b of [6, 2]) {
    const game = position([3], [4, b, 0], { round: 3, trialIds: ['reverse'], keeperTipsy: 1, rng: () => ({ pick: a => a[0], shuffle: a => a }) });
    const next = play(game, 'C0x T0');
    assert.equal(next.playerTipsy, 7);
    assert.equal(next.keeperTipsy, 7 - Math.abs(pairs[b].value));
    assert.equal(next.last.transfer, 6);
    assert.deepEqual(next.last.received, ['zeus']);
  }
  const cooled = play(position([3], [6, 4, 0]), 'C0x T0');
  assert.equal(cooled.playerTipsy, 5);
  assert.equal(cooled.last.transfer, 0);
});

test('every trial and both orders of nine compatible pairs, P=7/8, rounds 3/6/9', () => {
  for (const round of [3, 6, 9]) {
    const singles = new Set(), doubles = new Set();
    for (const first of trials.keys()) for (const second of trials.keys()) {
      if (first === second) continue;
      for (const p of [7, 8]) {
        const calls = [];
        const rng = purpose => {
          calls.push(purpose);
          return { shuffle: a => purpose.endsWith('/trial') ? [first, second, ...a.filter(i => i !== first && i !== second)] : a,
            pick: a => a[0], nextInt: () => 0 };
        };
        const next = step(position([0], [5, 0, 2], { round: round - 1, playerTipsy: p - 1, rng }), take);
        assert.equal(next.trialIds.length, p === 7 ? 1 : 2);
        assert.equal(next.trialIds[0], trials[first]);
        if (p === 8 && Math.abs(first - second) !== 4) assert.equal(next.trialIds[1], trials[second]);
        assert(!(next.trialIds.includes('reverse') && next.trialIds.includes('ward')));
        (p === 7 ? singles : doubles).add(next.trialIds.join(','));
        const again = step(next, reroll);
        assert.deepEqual(again.trialIds, next.trialIds);
        assert.equal(again.free, next.free);
        assert.deepEqual(calls, [`r/${round - 1}/keeper`, `r/${round}/trial`,
          ...(next.trialIds.includes('seal') ? [`r/${round}/free`] : []), `r/${round}/tray/0`, `r/${round}/tray/1`]);
      }
    }
    assert.equal(singles.size, 5);
    assert.equal(doubles.size, 18);
  }
});

test('Fog thresholds precede Toll, tax can unlock the next card and never causes passout', () => {
  for (const [i, pair] of pairs.entries()) {
    const game = position([i], undefined, { trialIds: ['fog', 'toll'], playerTipsy: pair.min + 1 });
    assert.equal(view(game).hand[0].min, pair.min + 2);
    assert.equal(view(game).hand[0].why, 'threshold');
    assert.equal(view({ ...game, playerTipsy: pair.min + 2 }).hand[0].why, null);
  }
  const game = position([0, 2], undefined, { trialIds: ['toll'], playerTipsy: 3 });
  reject(game, ['mg-cup-card', '1-0']);
  const next = play(game, 'C00 C00 T0');
  assert.equal(next.last.tax, 2);
  assert.equal(next.playerTipsy, 9);
  const limit = play({ ...game, playerTipsy: 11 }, 'C00');
  assert.equal(view(limit).hand[0].why, 'tax');
  reject(limit, ['mg-cup-card', '0-0']);
  assert.equal(step(limit, take).last.tax, 1);
});

test('Ward boundaries, simultaneous collapse, exact limits and round-nine points', () => {
  for (const raw of [14, 15, 18, 19]) for (const ward of [false, true]) for (const falls of [false, true]) {
    const game = position([], [0, 4, 1], { trialIds: ward ? ['ward'] : [], round: 6, keeperTipsy: raw - 6,
      playerTipsy: falls ? 11 : 10, rng: () => ({ pick: a => a[0], shuffle: a => a }) });
    const next = step(game, take);
    const saved = ward && raw >= 15 && raw < 19;
    const down = raw >= 15 && !saved;
    assert.equal(next.last.saved, saved);
    assert.equal(next.keeperTipsy, saved ? 12 : raw);
    assert.equal(next.outcome, falls ? down ? 'draw' : 'passout' : down ? 'win' : null);
    assert.equal(next.overkill, raw === 19 && !falls);
    assert.deepEqual(next.last.received, ['hermes']);
  }
  for (const [p, expected] of [[4, 'win'], [5, 'draw'], [6, 'points-loss']]) {
    const next = step(position([], [0, 4, 1], { round: 9, playerTipsy: p, keeperTipsy: 3,
      rng: () => ({ pick: a => a[0], shuffle: a => a }) }), take);
    assert.equal(next.round, 9);
    assert.equal(next.outcome, expected);
    assert.equal(next.phase, expected === 'win' ? 'claim' : 'terminal');
    reject(next, lock);
  }
});

test('Tavern progression and Seal stay bound to one instance despite duplicate cards and shifted slots', () => {
  let xpStart = 0;
  for (const seed of trialSeeds) {
    const { receipt } = cupReplay({ seed, xpStart }, true).plan;
    xpStart = receipt.xpEnd;
    assert.equal(xpStart, trialXP[seed]);
  }
  const { scene } = cupReplay(trial);
  const v = scene.view;
  assert.deepEqual([v.round, v.playerTipsy, v.keeperTipsy, v.trialIds], [6, 16, 10, ['seal', 'ward']]);
  assert.deepEqual(v.hand.map(c => c.id), names([0, 4, 0, 2, 5]));
  assert.deepEqual(v.choices['mg-cup-card'], ['0-0', '0-1', '0-2']);
  const next = playMinigame(scene, ['mg-cup-card', '0-0']).scene;
  assert(next.view.hand.every(c => c.why === 'seal'));
  assert(!allowsMinigameAction(next, ['mg-cup-card', '0-0']));
  assert(allowsMinigameAction(next, take));
  assert.deepEqual(cupReplay(trial).scene, scene);
});

test('seed 499 uses the reserved Chariot, then World, Strength and Fool, both claims award the same XP', () => {
  assert.throws(() => cupReplay(printedDouble), /Invalid fixture/);
  const { scene: third } = cupReplay({ ...double, commands: cupCommands('A A L') });
  assert.deepEqual(third.view.choices['mg-cup-card'], ['2-x']);
  const { scene } = cupReplay(double);
  assert.deepEqual([scene.phase, scene.view.playerTipsy, scene.view.keeperTipsy], ['pick', 9, 10]);
  assert.deepEqual(scene.view.cups.map(c => c.value), [-2, 1, 12]);
  const { view: v } = cupReplay(claim).scene;
  assert.equal(v.phase, 'claim');
  assert.equal(v.keeperTipsy - 15, 7);
  assert.deepEqual(v.last.received, names([6, 5]));
  assert.deepEqual(v.choices['mg-claim'], [v.prize.id, 'gold']);
  for (const choice of v.choices['mg-claim']) {
    const { plan } = cupReplay({ ...claim, commands: [...claim.commands, ['mg-claim', choice]] });
    const r = plan.receipt;
    assert.deepEqual(plan.effects, []);
    assert.deepEqual([r.gameId, r.r, r.col, r.outcome, r.round, r.keeperTipsy, r.xpGain, r.xpEnd, r.overkill],
      [id, 1, 0, 'win', 5, 22, 8, 8, true]);
    assert.equal(r.gold, choice === 'gold' ? 18 : 6);
    assert.equal(r.cardId, choice === 'gold' ? undefined : choice);
  }
});

test('Sandbox reveal and eight serial camp tables preserve host-specific progression', () => {
  const v = cupReplay(read).scene.view;
  assert.deepEqual([v.playerTipsy, v.keeperTipsy, v.hand.map(c => c.id)], [8, 8, names([5, 2])]);
  assert.deepEqual(v.cups.map(c => c.value), [5, null, null]);
  let xpStart = 0;
  for (let i = 0; i < 8; i++) {
    const { plan, commands } = cupReplay({ host: 'camp', seed: 2, serial: i + 1, xpStart }, true);
    const r = plan.receipt;
    assert.deepEqual(plan.effects, []);
    assert.equal(commands.length, 2 * resultRounds[i]);
    assert.deepEqual([r.round, r.xpEnd, r.gold, r.curse], [resultRounds[i], resultXP[i], 0, undefined]);
    if (i === 7) assert.deepEqual([r.outcome, r.playerTipsy, r.xpGain], ['win', 12, 9]);
    xpStart = r.xpEnd;
  }
});

test('prize RNG, gold-only fallback, forfeit and terminal receipts cannot be redirected or claimed again', () => {
  const classCards = [{ id: 'z', rarity: 'common' }, { id: 'a', rarity: 'common' }, { id: 'z', rarity: 'common' }];
  const context = cupContext({ ...claim, classCards });
  const game = claim.commands.reduce(step, deal(context));
  assert.deepEqual(view(game).prize, cupPrize(classCards, minigameRng(id, context, 'reward/class')));
  assert.throws(() => settle(game, 'gold'), /minigameNotTerminal/);
  const empty = claim.commands.reduce(step, deal({ ...claim, classCards: [{ id: 'rare', rarity: 'rare' }] }));
  assert.deepEqual(view(empty).choices, { 'mg-claim': ['gold'] });
  reject(empty, ['mg-claim', 'rare']);
  const done = step(empty, gold);
  assert.throws(() => settle(done, 'rare'));
  assert.equal(settle(done, 'gold').receipt.gold, 18);
  reject(done, gold);
  reject(done, forfeit);
  for (const active of [deal(), position([]), play(position([1]), 'C0x'), game]) {
    const ended = step(active, forfeit);
    const { receipt: r } = settle(ended);
    assert.deepEqual([r.outcome, r.gold, r.xpGain, r.overkill], ['forfeit', 0, 0, false]);
    assert.deepEqual(view(ended).legal, []);
    reject(ended, gold);
  }
  for (const host of ['story', 'sandbox']) {
    const win = { ...game, host };
    const cardId = game.prize.id;
    const plan = settle(step(win, ['mg-claim', cardId]), cardId);
    assert.deepEqual(plan.effects, [{ type: 'gold', amount: 6 }, { type: 'card-offer', pool: 'class', tier: 'common' }]);
    assert.equal(plan.offeredCardId, cardId);
    assert.equal(plan.receipt.xpGain, host === 'sandbox' ? 0 : 8);
    const loss = step(position([], undefined, { host, playerTipsy: 12 }), take);
    assert.deepEqual(settle(loss).effects, [{ type: 'curse', cardId: 'hungover' }]);
    const draw = step(position([], undefined, { host, playerTipsy: 12, keeperTipsy: 14 }), take);
    assert.deepEqual(settle(draw).effects, [{ type: 'gold', amount: 4 }]);
  }
});

test('reject hostile tuples before access, randomness, journal changes or disclosure', () => {
  const calls = [];
  const game = deal({}, purpose => {
    calls.push(purpose);
    return minigameRng(id, cupContext({ seed: 0 }), purpose);
  });
  const { scene, commands } = cupReplay({ seed: 0 });
  const before = structuredClone({ scene, commands, calls });
  let reads = 0;
  const accessor = (array, slot) => Object.defineProperty(array, slot, { get() { reads++; return 'mg-cup-lock'; } });
  const invalid = [null, undefined, {}, 1, 'mg-cup-lock', [], Array(1), ['mg-cup-card', ,], [null],
    ['mg-cup-lock', undefined], ['mg-cup-reroll', null], ['mg-forfeit', ''], ['mg-cup-take', 1],
    ['mg-cup-take', '0', '2'], ['mg-cup-card', '1-x', {}], ['mg-claim', null], ['mg-drink', 'self'],
    ['mg-start', id], accessor([...lock], 0), accessor([...take], 1),
    Object.assign([...lock], { revision: 0 }), Object.assign([...lock], { [Symbol()]: 1 }),
    Object.defineProperty([...lock], 'confirmed', { value: true }), { type: 'VERB', revision: 1 },
    ...['', '00', '-1', '3', ' 2', '2\n', 'x', '０'].map(s => ['mg-cup-take', s]),
    ...['', '0', '0-X', '0-3', '5-x', '0-00', '01-1', '1-x\n', '0--1'].map(s => ['mg-cup-card', s])];
  for (const action of invalid) {
    assert(!validCupCommand(action));
    reject(game, action);
    assert(!allowsMinigameAction(scene, action));
    assert.throws(() => playMinigame(scene, action), /invalidMinigameAction/);
  }
  assert.equal(reads, 0);
  assert(!validCupCommand(lock, KILN_CUP_DUEL));
  assert(!allowsMinigameAction(structuredClone(scene), lock));
  assert.deepEqual({ scene, commands, calls }, before);
  assert.deepEqual(view(step(game, lock)), view(step(deal(), lock)));
  assert.throws(() => kernel.deal({ ...game, xpStart: 1 }));
  for (const target of ['0-x', '1-0', '2-0', '4-2']) reject(position([0, 1]), ['mg-cup-card', target]);
});

test('all active phases advance within nine rounds and 45 commands, including repeated slot commands', () => {
  const sameSlot = position([0, 6, 2]);
  assert.deepEqual(play(sameSlot, 'C00 C00').hand, ['heracles']);
  let longest = 0;
  for (let seed = 0; seed < 200; seed++) {
    let game = deal({ seed, xpStart: 100 }), count = 0;
    while (game.phase !== 'terminal') {
      const v = view(game);
      assert(v.round <= 9 && v.hand.length <= v.handCap && ++count <= 45);
      const verb = v.legal.find(x => x !== 'mg-forfeit');
      assert(verb);
      const action = v.choices[verb] ? [verb, v.choices[verb][0]] : [verb];
      assert(allows(v, action));
      game = step(game, action);
    }
    longest = Math.max(longest, game.round);
    assert.deepEqual(view(game).legal, []);
  }
  assert.equal(longest, 9);
});

test('lazy streams retain the original coordinates and use no free or keeper draw without a choice', () => {
  const context = cupContext({ seed: 499 });
  let scene = openMinigame(id, context);
  context.seed = 1;
  context.source = 'changed';
  for (const action of double.commands) scene = playMinigame(scene, action).scene;
  assert.deepEqual(scene, cupReplay(double).scene);

  const calls = [];
  const rng = purpose => {
    calls.push(purpose);
    return { shuffle: items => purpose.endsWith('/trial') ? [2, 1, 3, 4, 0] : items, pick: a => a[0] };
  };
  const empty = play(position([5], undefined, { rng }), 'C0x T0');
  assert.deepEqual(empty.trialIds, ['seal']);
  assert.deepEqual(empty.hand, []);
  assert.deepEqual(calls, ['r/2/keeper', 'r/3/trial', 'r/3/tray/0']);
  calls.length = 0;
  play(position([1], undefined, { rng, round: 4, playerTipsy: 3 }), 'C0x T0');
  assert.deepEqual(calls, ['r/5/tray/0']);
});
