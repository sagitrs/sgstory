import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { minigameRng } from '../../src/engine/minigames.js';
import { CUP_XP, pantheonCupDuel as kernel, KILN_CUP_DUEL_V2 as gameId, PANTHEON_PAIRS, PANTHEON_TRIALS } from '../../src/engine/pantheon-cup-duel.js';
import { PANTHEON_CUP_PRINTING } from '../../src/worlds/minigame-printings.js';

const ids = PANTHEON_PAIRS.map(p => p.id);
const index = id => ids.indexOf(id);
const value = id => PANTHEON_PAIRS[index(id)].value;
const slots = [0, 1, 2];
const orders = ['012', '021', '102', '120', '201', '210'];
const card = (slot, target = 'x') => ['mg-cup-card', `${slot}-${target}`];
const take = slot => ['mg-cup-take', String(slot)];
const available = (view, id) => view.hand.find(c => !c.locked && c.id === id);

function* naive(view, rng) {
  if (rng.nextInt(1, 3) === 1) yield ['mg-cup-reroll'];
  view = yield ['mg-cup-lock'];
  while (view.phase === 'play') {
    const cards = view.hand.filter(c => !c.locked);
    if (!cards.length || rng.nextInt(0, 1) === 0) break;
    const { slot } = rng.pick(cards);
    const targets = view.choices['mg-cup-card'].filter(t => Number(t[0]) === slot)
      .map(t => t[2] === 'x' ? -1 : Number(t[2]));
    const target = rng.pick(targets);
    view = yield card(slot, target === -1 ? 'x' : target);
  }
  yield take(rng.pick(slots));
}

function score(view, faces, finisher, slot, opponent, tax) {
  const { playerTipsy: p, keeperTipsy: k, trialIds } = view;
  const a = finisher === 'ares' ? 0 : finisher === 'dionysus' ?
    faces[0] + faces[1] + faces[2] - faces[slot] : faces[slot];
  const b = faces[opponent];
  const transfer = finisher === 'cupid' ? Math.max(0, a) : 0;
  const player = Math.max(0, p + tax + a - transfer);
  let keeper = Math.max(0, k + (trialIds.includes('reverse') ? -Math.abs(b) : b) + transfer);
  if (trialIds.includes('ward') && keeper >= 15 && keeper < 19) keeper = 12;
  if (player >= view.playerMaxTipsy) return keeper >= 15 ? 0 : -100;
  if (keeper >= 15) return keeper >= 19 ? 110 : 100;
  return keeper - k - 1.1 * (player - p);
}

function plan(view) {
  const possibilities = orders.map(order => [...order].map(i => view.tray[i]))
    .filter(ids => view.cups.every(c => !c.id || c.id === ids[c.slot])).map(ids => ids.map(value));
  const modifiers = [{ id: null, target: -1 }];
  for (const id of ['heracles', 'hecate']) {
    if (available(view, id)) for (const target of slots) modifiers.push({ id, target });
  }
  let best = -Infinity, action;
  for (const { id, target } of modifiers) {
    const variants = possibilities.map(values => values.map((v, i) => i !== target ? v : id === 'heracles' ? 2 * v : -3));
    for (const finisher of [null, 'dionysus', 'cupid', 'ares']) {
      if (finisher && !available(view, finisher)) continue;
      const count = Number(!!id) + Number(!!finisher);
      const tax = view.trialIds.includes('toll') ? count : 0;
      if (view.playerTipsy + tax >= view.playerMaxTipsy) continue;
      for (const slot of slots) {
        const opponents = finisher === 'dionysus' ? [slot] : slots.filter(i => i !== slot);
        let total = 0;
        for (const faces of variants) for (const opponent of opponents) {
          total += score(view, faces, finisher, slot, opponent, tax);
        }
        const mean = total / (variants.length * opponents.length) - 0.85 * count;
        if (mean > best + 1e-8) {
          best = mean;
          action = { id, target, finisher, slot };
        }
      }
    }
  }
  return action;
}

function* tactical(view) {
  const sum = view.tray.reduce((n, id) => n + value(id), 0);
  if ((sum >= 12 && view.playerMaxTipsy - view.playerTipsy <= 7 &&
      !['cupid', 'ares', 'hecate'].some(id => available(view, id))) ||
      (sum < 7 && view.keeperTipsy >= 9 && !view.trialIds.includes('reverse'))) yield ['mg-cup-reroll'];
  view = yield ['mg-cup-lock'];
  if (view.cups.some(c => c.id === null)) {
    const world = available(view, 'zeus'), judge = available(view, 'hermes');
    if (world) view = yield card(world.slot);
    else if (judge) view = yield card(judge.slot, view.cups.findIndex(c => c.id === null));
  }
  const { id, target, finisher, slot } = plan(view);
  if (id) view = yield card(available(view, id).slot, target);
  if (finisher) yield card(available(view, finisher).slot);
  yield take(slot);
}

function table(seed, xpStart, policy) {
  const context = { seed, source: `tavern/${PANTHEON_CUP_PRINTING}`, r: 1, col: 0, host: 'tavern', xpStart, classCards: [] };
  let game = kernel.deal({ ...context, rng: purpose => minigameRng(gameId, context, purpose) });
  let view = kernel.publicView(game);
  let commands = 0, points = 0, cards = 0, trials = 0;
  const log = [];
  function submit(action) {
    assert(++commands <= 45 && kernel.allows(view, action), JSON.stringify({ seed, xpStart, commands, action }));
    game = kernel.step(game, action);
    view = kernel.publicView(game);
    assert(view.hand.length <= view.handCap);
    if (view.phase === 'play' || view.phase === 'pick') assert.equal(view.choices['mg-cup-take'].length, 3);
    points++;
    return view;
  }
  while (view.phase === 'tray') {
    const { round, hand, trialIds } = view;
    assert(round === log.length + 1 && round <= 9);
    const free = trialIds.includes('seal') ? hand.findIndex(c => c.why !== 'seal') : -1;
    if (trialIds.length) trials++;
    const moves = policy(view, policy === naive && minigameRng(gameId, context, `r/${round}/naive`));
    const played = [];
    let move = moves.next();
    while (!move.done) {
      const action = move.value, [verb, target] = action, before = view;
      if (verb === 'mg-cup-card') {
        assert(round > 1);
        played.push(index(before.hand[target[0]].id));
        cards++;
        if (target[2] !== 'x') points++;
      }
      const after = submit(action);
      if (verb === 'mg-cup-take') {
        if (before.finisher === 'dionysus') points++;
        const { faces, opponent, mine, playerTipsy, keeperTipsy } = after.last;
        assert.equal(new Set([...mine, opponent]).size, mine.length + 1);
        assert.equal(new Set(faces.map(f => f.id)).size, 3);
        assert([playerTipsy, keeperTipsy].every(x => Number.isInteger(x) && x >= 0));
        const finalHand = [...before.hand.map(c => c.id), ...after.last.received].slice(-before.handCap);
        assert.deepEqual(after.hand.map(c => c.id), finalHand);
        log.push([round, trialIds.map(id => PANTHEON_TRIALS.indexOf(id)), free, before.tray.map(index),
          faces.map(c => index(c.id)), before.cups.map(c => ({ base: 1, double: 2, moon: 0 })[c.mark]),
          played, index(before.finisher), Number(target), opponent, playerTipsy, keeperTipsy, finalHand.map(index)]);
      }
      move = moves.next(after);
    }
  }
  const choice = view.phase === 'claim' ? 'gold' : undefined;
  if (choice) submit(['mg-claim', choice]);
  assert.equal(view.phase, 'terminal');
  const { receipt } = kernel.settle(game, choice);
  assert(receipt && log.length === receipt.round);
  const out = ['win', 'draw'].includes(receipt.outcome) ? receipt.outcome : 'loss';
  const seconds = 5 + 7 * log.length + 1.5 * points + 2 * cards + 2 * trials;
  return { log, out, receipt, commands, seconds, points };
}

function progression(start, end) {
  const levels = [], full = [];
  let three = 0, five = 0;
  for (let i = start; i <= end; i++) {
    let xp = 0, first = Infinity, t = 0;
    while (xp < 100) {
      assert(t < 1000, `Stalled XP progression for seed ${i}`);
      const { receipt } = table(i + 2048 * t, xp, naive);
      t++;
      if (receipt.outcome === 'win') first = Math.min(first, t);
      if (xp < 40 && receipt.xpEnd >= 40) levels.push(t);
      xp = receipt.xpEnd;
    }
    full.push(t);
    if (first <= 3) three++;
    if (first <= 5) five++;
  }
  const percentile = (a, p) => a.sort((x, y) => x - y)[Math.ceil(a.length * p) - 1];
  return [percentile(levels, 0.5), percentile(full, 0.5), percentile(full, 0.9), full[0], full.at(-1), three, five];
}

const args = process.argv.slice(2);
const option = (name, fallback) => args.find(arg => arg.startsWith('--' + name + '='))?.split('=')[1] ?? fallback;
const [start, end] = option('seeds', '0..2047').split('..').map(Number);
const levels = option('levels', '0,1,2,3,4').split(',').map(Number).sort((a, b) => a - b);
assert(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end >= start);
assert(levels.every(l => CUP_XP[l] !== undefined) && new Set(levels).size === levels.length);
const hash = createHash('sha256');
const n = end - start + 1;
const percent = x => (100 * x / n).toFixed(2) + '%';
const trialTypes = new Set();
const randomWins = new Set();
let tacticalOnly = 0, randomOnly = 0;
let tables = 0, rounds = 0, comparisons = 0;
console.log('Level Policy Wins Rate Draws Overkills Rate MeanRounds Seconds Points Comparisons MaxCommands R3/R6/R9 Single/Double');
for (const level of levels) for (const policy of [naive, tactical]) {
  const reached = [0, 0, 0], sizes = [0, 0];
  let wins = 0, draws = 0, over = 0, count = 0, seconds = 0, points = 0, compare = 0, max = 0;
  for (let seed = start; seed <= end; seed++) {
    const result = table(seed, CUP_XP[level], policy);
    const { log, out, receipt } = result;
    hash.update(JSON.stringify([seed, level, Number(policy === tactical), log, out, Number(receipt.overkill)]) + '\n');
    tables++;
    if (level === 0) {
      if (policy === naive && out === 'win') randomWins.add(seed);
      if (policy === tactical && out === 'win' && !randomWins.has(seed)) tacticalOnly++;
      if (policy === tactical && out !== 'win' && randomWins.has(seed)) randomOnly++;
    }
    for (const [round, trials] of log) {
      if (round % 3 !== 0) {
        assert.equal(trials.length, 0);
        continue;
      }
      assert(trials.length === 1 || trials.length === 2);
      reached[round / 3 - 1]++;
      sizes[trials.length - 1]++;
      for (const trial of trials) trialTypes.add(trial);
    }
    wins += Number(out === 'win');
    draws += Number(out === 'draw');
    over += Number(receipt.overkill);
    count += log.length;
    seconds += result.seconds;
    points += result.points;
    compare += Number(log.length === 9 && receipt.playerTipsy < 13 + level * 2 && receipt.keeperTipsy < 15);
    max = Math.max(max, result.commands);
  }
  rounds += count;
  comparisons += compare;
  console.log(level, policy.name, wins, percent(wins), draws, over, percent(over), (count / n).toFixed(2),
    (seconds / n).toFixed(1), (points / n).toFixed(2), compare, max, reached.join('/'), sizes.join('/'));
}
const digest = hash.digest('hex');
if (levels.includes(0)) console.log('Lv0 tactical-only wins', tacticalOnly, 'naive-only wins', randomOnly);
console.log(`Tables=${tables} rounds=${rounds} comparisons=${comparisons} trialTypes=${trialTypes.size} illegal=0 softlocks=0`);
console.log('SHA-256', digest);
if (args.includes('--progression')) {
  const stats = progression(start, end);
  const [lv2, lv4, p90, min, max, three, five] = stats;
  console.log(`Progression n=${n} median Lv2=${lv2} Lv4=${lv4} P90=${p90} range=${min}..${max}`);
  console.log(`Win by 3: ${three}/${n} (${percent(three)}) by 5: ${five}/${n} (${percent(five)})`);
  if (start === 0 && end === 2047) assert.deepEqual(stats, [4, 8, 9, 5, 12, 1545, 1923]);
}
if (start === 0 && end === 2047 && levels.length === 5) {
  assert.deepEqual([tacticalOnly, randomOnly, trialTypes.size], [1129, 84, 5]);
  assert.equal(digest, '50876c8a35451f563190d1074716a3712cd89abd8fba7c18aa335df5d60969fa');
  assert.deepEqual([tables, rounds, comparisons], [20480, 109840, 987]);
}
