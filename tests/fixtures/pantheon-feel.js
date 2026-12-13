import assert from 'node:assert/strict';
import { minigameRng } from '../../src/engine/minigames.js';
import { cupTier, pantheonCupDuel, PANTHEON_PAIRS } from '../../src/engine/pantheon-cup-duel.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { drunkTier, keeperPose } from '../../src/ui/pantheon-art.js';
import { planPantheon } from '../../src/ui/pantheon-fx.js';
import { tavernCodec } from '../../src/ui/tavern-storage.js';
import { cupCommands, cupContext, cupReplay, double, claim, trial } from './pantheon-cup.js';
import { cup, openCup, readCup, trainedCup } from './tavern.js';

export function view(state) {
  const { scene, receipt } = tavernRules.replay(state.active ?? state.last);
  return scene?.view ?? receipt;
}

export function step(state, command) {
  const before = view(state);
  assert.ok(pantheonCupDuel.allows(before, command));
  const next = tavernRules.advance(state, command), after = view(next);
  assert.equal(next.revision, state.revision + 1);
  assert.deepEqual((next.active ?? next.last).commands, [...state.active.commands, command]);
  const shot = { before, command };
  for (const pace of ['standard', 'fast']) {
    const plan = planPantheon(shot, after, pace, false);
    assert.ok(plan.duration && plan.cues.length && plan.audio.length, JSON.stringify(command));
    assert.ok(plan.cues.every(c => c.at >= 0 && c.duration > 0 && c.at + c.duration <= plan.duration));
  }
  const reduced = planPantheon(shot, after, 'standard', true);
  assert.deepEqual([reduced.duration, reduced.cues], [0, []]);
  return { state, before, command, next, after };
}

function trajectory({ seed, commands }, prior) {
  let state = openCup({ seed }, prior);
  return commands.map(command => {
    const event = step(state, command);
    state = event.next;
    return event;
  });
}

const path = (seed, script) => trajectory({ seed, commands: cupCommands(script) });
const result = trainedCup();
const pressure = trajectory(trial, result), finish = trajectory(double);
const points = cupReplay({ seed: 108 }, true);
assert.deepEqual(points.commands.at(-1), ['mg-claim', 'gold']);
export const cycles = path(2, "R L T0 R L C0x T0 R L C0x T0 R L C00 T0 R L T0 R L C00 C0x T0 R L C00 C00 T0 R L");
export const marathon = trajectory({ seed: 108, commands: points.commands.slice(0, -1) });
const chariot = path(0, 'A A L C0x T0'), lovers = path(0, 'A A A L C1x T0');
const duplicate = path(23, 'A A L C10 C11');
export const events = {
  lock: chariot[0], toast: chariot[1], reroll: path(0, 'R')[0],
  toll: chariot[3], chariot: chariot[5], smash: chariot[6],
  lovers: lovers.at(-2), transfer: lovers.at(-1), critical: path(0, 'A A A A').at(-1),
  strength: path(1, 'A L C10').at(-1), reverse: path(1, 'A A').at(-1),
  seal: path(2, 'A A').at(-1), world: path(2, 'A A L C2x').at(-1),
  moon: path(3, 'A A L C10').at(-1),
  // §9.2 ends on round five. A fifth automatic toast already terminates this table.
  draw: path(3, 'A A A A L T1').at(-1), fog: path(6, 'A A').at(-1),
  judgement: trajectory(readCup).at(-1), full: pressure.at(-2), trial: pressure.at(-1),
  save: path(72, 'A A A A A L T2').at(-1), breach: path(109, 'A A A A A L T1').at(-1),
  fool: finish.at(-1), overkill: step(finish.at(-1).next, claim.commands.at(-1)),
  points: marathon.at(-1), first: duplicate.at(-2), second: duplicate.at(-1),
};
export const parity = [220, 226].map(seed => path(seed, 'L')[0]);
export const states = { result, full: events.full.next, trial: events.trial.next,
  read: openCup(readCup), double: openCup(double), claim: openCup(claim) };

export const ritualEvents = {
  hecate: path(0, 'A L T2').at(-1),
  chilled: path(3, 'A A L C10 T0').at(-1),
  critical: events.critical,
  kept: path(0, 'A A A A L C0x T2').at(-1),
  overflow: path(0, 'A A A A L C1x T0').at(-1),
  reverseGift: path(1, 'A A L C2x T0').at(-1),
  passout: path(14, 'A A L C0x T0').at(-1),
  solo: path(109, 'A A A A A L C2x T1').at(-1),
};
export const fullHands = [states.trial, ...[20, 0].map(seed =>
  openCup({ seed, commands: cupCommands('A A A A L') }, states.result))];

function verify() {
  const eq = assert.deepEqual;
  for (const { state, next } of [...Object.values(events), ...parity]) {
    for (const s of [state, next]) eq(tavernCodec.decode(tavernCodec.encode(s)).run.state, s);
  }
  eq(Object.keys(events).length, 26);
  const { hecate, chilled, kept, overflow, reverseGift, passout, solo } = ritualEvents;
  eq(Object.values(ritualEvents).map(({ before, after: { last } }) =>
    [before.playerTipsy, last.playerTipsy, last.received, last.discarded]), [
    [1, 0, ['hecate'], []], [5, 2, ['zeus'], []], [8, 12, ['cupid'], ['ares']],
    [12, 10, ['hecate'], []], [12, 11, ['ares', 'hecate'], ['cupid']],
    [10, 10, ['zeus'], []], [8, 17, ['dionysus', 'zeus'], ['heracles']], [12, 12, [], []],
  ]);
  eq([hecate.after.last.faces[2].value, chilled.after.last.faces[0].value, chilled.after.last.tax,
    kept.before.finisher, kept.after.last.transfer, overflow.before.hand[0].id], [-2, -3, 1, 'cupid', 0, 'cupid']);
  eq([reverseGift.after.last.trialIds, reverseGift.before.keeperTipsy, reverseGift.after.keeperTipsy,
    reverseGift.after.last.transfer], [['reverse', 'toll'], 7, 9, 6]);
  eq(['standard', 'fast'].map(mode => planPantheon(passout, passout.after, mode).duration), [3960, 1100]);
  eq([passout.after.outcome, solo.before.keeperTipsy, solo.after.keeperTipsy, solo.after.outcome,
    solo.after.overkill, solo.after.last.trialIds.includes('ward')], ['passout', 14, 19, 'win', true, true]);
  const red = view(fullHands[1]);
  eq([red.level, red.playerTipsy, red.playerMaxTipsy, red.hand[2].id], [4, 18, 21, 'heracles']);
  eq(states.trial, openCup(trial, result));
  eq(states.read, events.judgement.next);
  eq(states.double, events.fool.next);
  eq(states.claim, events.overkill.next);
  const { lock, chariot, smash, transfer, critical, strength, world, moon, judgement, fog,
    full, save, breach, draw, overkill, points: win } = events;
  const hidden = v => eq(v.cups.map(c => [c.id, c.value]), [[null, null], [null, null], [null, null]]);
  eq([lock.before.phase, lock.before.round, keeperPose(lock.before.keeperTipsy)], ['tray', 1, 'calm']);
  hidden(lock.after);
  for (const [e, start] of [[chariot, 5], [moon, 4]]) {
    eq([e.before.round, e.before.trialIds, e.before.playerTipsy, e.after.playerTipsy], [3, ['toll'], start, start + 1]);
  }
  eq([chariot.after.finisher, smash.after.last.smashed, smash.after.last.mine, smash.after.last.received,
    smash.after.last.tax, smash.after.playerTipsy], ['ares', 0, [], [], 1, 6]);
  eq([transfer.before.finisher, transfer.before.playerTipsy, transfer.before.keeperTipsy,
    transfer.after.playerTipsy, transfer.after.keeperTipsy, transfer.after.last.transfer], ['cupid', 8, 2, 8, 11, 4]);
  eq([critical.after.playerTipsy, critical.after.playerMaxTipsy, drunkTier(12, 13)], [12, 13, 3]);
  hidden(strength.after);
  hidden(moon.after);
  eq([strength.after.cups[0].mark, moon.after.cups[0].mark], ['double', 'moon']);
  eq(step(moon.next, cupCommands('T0')[0]).after.last.faces[0].value, -3);
  for (const id of ['reverse', 'seal', 'fog', 'toll']) {
    const { after } = events[id];
    eq(after.round, 3);
    assert.ok(after.trialIds.includes(id));
  }
  for (const card of fog.after.hand) eq(card.min, PANTHEON_PAIRS.find(p => p.id === card.id).min + 2);
  hidden(world.before);
  eq(world.before.trialIds, ['seal', 'reverse']);
  eq(world.after.cups.map(c => c.id).sort(), [...world.before.tray].sort());
  const values = world.after.cups.map(c => c.value);
  eq(values, [...values].sort((a, b) => a - b));
  hidden(judgement.before);
  eq(judgement.after.cups.map(c => c.id), ['hecate', null, null]);
  const v = full.after;
  eq([v.phase, v.level, v.round, v.playerTipsy, v.playerMaxTipsy, v.keeperTipsy, v.keeperMaxTipsy,
    v.trialIds, v.tray], ['tray', 4, 6, 16, 21, 10, 15, ['seal', 'ward'], ['zeus', 'heracles', 'cupid']]);
  for (const hand of [v.hand, events.trial.after.hand]) {
    eq(hand.map(c => c.id), ['hermes', 'zeus', 'hermes', 'heracles', 'ares']);
    eq(hand.map(c => c.why), [null, 'seal', 'seal', 'seal', 'seal']);
    eq(hand.map(c => c.locked), [false, true, true, true, true]);
  }
  eq([save.before.keeperTipsy, save.after.keeperTipsy, save.after.playerTipsy, save.after.last.saved], [14, 12, 8, true]);
  assert.ok(save.after.last.trialIds.includes('ward'));
  for (const [e, p, k, ward] of [[breach, 13, 19, true], [draw, 14, 20, false]]) {
    const { after: a } = e;
    eq([a.playerTipsy, a.keeperTipsy, a.last.trialIds.includes('ward'), a.last.saved, a.outcome, a.overkill],
      [p, k, ward, false, 'draw', false]);
  }
  eq(finish.slice(-3).map(e => e.before.hand[e.command[1][0]].id), ['zeus', 'heracles', 'dionysus']);
  const a = overkill.after;
  eq([a.phase, a.last.mine, a.last.opponent, a.last.faces[2], a.playerTipsy, a.keeperTipsy, a.overkill],
    ['claim', [0, 1], 2, { id: 'zeus', value: 12 }, 8, 22, true]);
  eq([a.prize.id, 'gold'].map(id => view(tavernRules.advance(states.claim, ['mg-claim', id])).gold), [6, 18]);
  eq([win.before.round, win.after.outcome, win.after.keeperTipsy, win.after.overkill], [9, 'win', 14, false]);
  eq(view(tavernRules.advance(win.next, points.commands.at(-1))), points.plan.receipt);
  const r = view(result), tier = cupTier(r.xpEnd);
  eq([r.xpStart, r.xpGain, r.xpEnd, tier.playerMaxTipsy, tier.handCap], [85, 15, 100, 21, 5]);
  eq(parity[0].before, parity[1].before);
  eq(parity[0].after, parity[1].after);
  hidden(parity[0].after);
  const orders = parity.map(({ state, command, after }) => {
    const ctx = cupContext(state.active);
    const game = pantheonCupDuel.deal({ ...ctx, rng: purpose => minigameRng(cup, ctx, purpose) });
    const locked = pantheonCupDuel.step(game, command);
    eq(pantheonCupDuel.publicView(locked), after);
    return locked.cups.map(c => c.id);
  });
  assert.notDeepEqual(...orders);
}
verify();
