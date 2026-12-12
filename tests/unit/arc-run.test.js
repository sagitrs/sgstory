import test from 'node:test';
import assert from 'node:assert/strict';
import { arcPublic, arcTower, createArc, quoteArc, stepArc, storyCopy } from '../../src/engine/arc-run.js';
import { towerDraft, towerReachable } from '../../src/engine/tower-run.js';
import { FIRST_KILN_PAY } from '../../src/worlds/era-rules.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';

const { init } = campaignCase('quick');
const verb = (verbId, entityId = null, selection) => ({ type: 'VERB', verbId, entityId,
  ...(selection !== undefined && { selection }) });
const special = (op, args) => ({ type: 'ARC', op, ...args });
function play(s, intent) {
  const q = quoteArc(s, intent);
  assert.ok(q.allowed && q.command, q.reasonKey);
  return stepArc(s, q.command);
}
function reject(s, intent, reason) {
  const q = quoteArc(s, intent);
  assert.equal(q.allowed, false);
  assert.equal(q.command, null);
  if (reason) assert.equal(q.reasonKey, reason);
  const events = [];
  assert.throws(() => stepArc(s, { ...intent, campaignId: s.campaignId, revision: s.revision }, e => events.push(e)));
  assert.deepEqual(events, []);
}
function at(name, skip = 0) {
  const { init, commands } = campaignCase(name);
  return commands.slice(0, commands.length - skip).reduce((s, cmd) => stepArc(s, cmd).state, createArc(init));
}

test('strict init, one quick departure, inert camp and confirmed job switch', () => {
  for (const invalid of [{ extra: 0 }, { seed: {} }, { initialJobId: 'mage' }, { campaignId: '??' },
    { start: 'camp', loadout: { ...init.loadout, principal: 1 } }, { loadout: { ...init.loadout, principal: 200 } }]) {
    assert.throws(() => createArc({ ...init, ...invalid }));
  }
  const camp = createArc({ ...init, start: 'camp' });
  const swap = quoteArc(camp, { type: 'SWITCH_JOB', jobId: 'rogue' });
  assert.ok(swap.requiresConfirm);
  assert.throws(() => stepArc(camp, { ...swap.command, confirmed: false }));
  const rogue = stepArc(camp, swap.command).state;
  assert.equal(arcPublic(rogue).job, 'rogue');
  const s = play(rogue, verb('embark', 'tower:21')).state;
  assert.equal(s.actor.activeLeg.scene.kind, 'fight');
  assert.equal(s.revision, 2);
  assert.equal(s.meta.held.length, 0);
  const quick = createArc({ ...init, loadout: { ...init.loadout, principal: 80 } });
  assert.equal(quick.revision, 0);
  assert.equal(quick.actor.activeLeg.legId, 'leg-1');
  assert.equal(quick.actor.activeLeg.principalLeft, 80);
  assert.equal(quick.meta.held[0].cardId, 'twin-cut');
  assert.deepEqual(arcTower(quick).base.vaultCards, []);
  const back = play(quick, verb('recall')).state;
  assert.equal(back.actor.base.treasury, camp.actor.base.treasury);
  reject(back, { type: 'SWITCH_JOB', jobId: 'rogue' });
  reject(back, verb('embark', 'f21-3', { routeKind: 'commission' }));
  reject(back, verb('salvage-card', quick.meta.kitId));
  reject(back, verb('embark', 'tower:21', { loadout: { vaultCardIds: [quick.meta.kitId] } }));
  const again = play(back, verb('embark', 'tower:21')).state;
  assert.equal(again.actor.activeLeg.legId, 'leg-2');
  assert.equal(again.meta.kitId, quick.meta.kitId);
});

test('invalid shapes, stamp, pending, and fabricated economics cannot reach the reducer', () => {
  const s = createArc(init);
  const q = quoteArc(s, { type: 'END_TURN' });
  for (const patch of [{ revision: -1 }, { campaignId: 'other' }, { receipts: [] }, { params: {} }, { confirmed: true }]) {
    assert.throws(() => stepArc(s, { ...q.command, ...patch }));
  }
  for (const patch of [{ schema: 'worlds/8' }, { rules: 'arc/2' }, { meta: { ...s.meta, job: 'rogue' } },
    { meta: { ...s.meta, pending: { kind: 'deploy' } } }, { meta: { ...s.meta, nextDepth: 'tower:22' } }]) {
    assert.throws(() => stepArc({ ...s, ...patch }, q.command));
  }
  assert.throws(() => stepArc(s, Object.create(q.command)));
  reject(s, special('bogus'));
  reject(s, { type: 'PLAY_CARD', cardInstanceId: 'card-999' });
  const result = stepArc(s, q.command);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.state.actor.activeLeg.scene.combat) && Object.isFrozen(result.receipts));
  assert.deepEqual(Reflect.ownKeys(result.state.actor).filter(k => typeof k === 'symbol'), []);
  assert.deepEqual(result.state.actor.ledgerHead.pendingEntries, []);
  assert.throws(() => stepArc(result.state, q.command));
});

test('only reachable doors, read-only discovery and paid Bardin help', () => {
  const fork = at('fork');
  assert.deepEqual(arcPublic(fork).doors.map(d => d.id), towerReachable(arcTower(fork)).map(d => d.id));
  reject(fork, verb('select-node', 'kiln:3:11:0'));
  const offer = at('bardin', 1);
  reject(offer, verb('pass'), 'pendingChoice');
  reject(offer, verb('next-floor'), 'pendingChoice');
  const back = play(offer, verb('return')).state;
  assert.deepEqual(back.meta.contracts[offer.actor.activeLeg.routeKey].offered, [3]);
  const s = at('bardin');
  for (const intent of [verb('talk', 'bardin'), verb('observe', 'workbench')]) {
    const q = quoteArc(s, intent);
    assert.ok(q.allowed && q.readOnly && !q.command);
    assert.throws(() => stepArc(s, { ...intent, campaignId: s.campaignId, revision: s.revision }));
  }
  assert.equal(arcPublic(s).choices.find(c => c.picker?.verbId === 'lend-a-hand').cost.hp, 7);
  const attack = play(s, verb('attack', 'bardin')).state;
  assert.equal(attack.actor.activeLeg.scene.kind, 'fight');
  assert.equal(attack.meta.flags.helpedBardin, false);
  const refit = at('refit');
  assert.ok(refit.meta.flags.helpedBardin);
  const id = refit.meta.pending.ids[0];
  const fight = play(refit, special('refit', { id })).state;
  assert.equal(fight.actor.activeLeg.scene.origin.opening.refitId, id);
  reject(fight, special('refit', { id }));
  assert.ok(storyCopy('refit', 'zh').includes('铆') && storyCopy('refit', 'en').includes('Rivets'));
});

test('smith, guard, work, rescue and automatic delivery use real payments and stamps', () => {
  const s = at('shop');
  const smith = special('smith', { id: arcPublic(s).choices.find(c => c.picker?.verbId === 'smith').picker.ids[0] });
  const { command, requiresConfirm } = quoteArc(s, smith);
  assert.ok(requiresConfirm);
  const { confirmed, ...unconfirmed } = command;
  assert.throws(() => stepArc(s, unconfirmed));
  const bought = stepArc(s, command).state;
  assert.equal(s.actor.activeLeg.earnedLeft - bought.actor.activeLeg.earnedLeft, 25);
  reject(bought, smith, 'alreadyUsed');
  const fight = play(bought, verb('pass')).state;
  const guard = play(fight, special('guard')).state;
  assert.equal(guard.actor.activeLeg.scene.combat.player.energy, fight.actor.activeLeg.scene.combat.player.energy - 1);
  reject(guard, special('guard'), 'alreadyUsed');
  assert.deepEqual(arcPublic(guard).contract.stamps, []);
  const rescue = at('rescue');
  assert.equal(rescue.meta.pending.row, 6);
  assert.ok(arcPublic(play(rescue, special('contract', { accept: true })).state).contract.accepted);
  const rest = at('endpoint-ready', 2);
  const ready = play(rest, special('work')).state;
  assert.equal(ready.actor.activeLeg.hp, rest.actor.activeLeg.hp);
  assert.ok(arcPublic(ready).contract.canDeliver);
  const denied = at('endpoint-denied');
  const deliver = arcPublic(ready).choices.find(c => c.intent?.verbId === 'deliver').intent;
  reject(denied, deliver, 'contractRequired');
  const { state, receipts } = play(ready, deliver);
  assert.equal(state.meta.pending.kind, 'legacy');
  assert.equal(state.actor.activeLeg, null);
  assert.equal(receipts.filter(r => r.kind === 'first-pay').length, 1);
  assert.equal(state.actor.base.treasury, ready.actor.base.treasury + FIRST_KILN_PAY + ready.actor.activeLeg.earnedLeft);
  reject(state, deliver);
});

test('terminal draft is still locked until settlement, claim and decline conserve first pay', () => {
  const s = at('clear-draft'), leg = s.actor.activeLeg;
  assert.equal(s.meta.pending, null);
  assert.equal(s.meta.nextDepth, 'tower:21');
  assert.ok(s.actor.firstPay);
  reject(s, verb('embark', 'tower:22'));
  reject(s, verb('next-floor'));
  const recall = arcPublic(s).recall;
  assert.equal(recall.lostGold, 0);
  assert.equal(recall.earned, leg.earnedLeft);
  for (const id of [null, towerDraft(arcTower(s))[0]]) {
    const { state, receipts } = play(s, verb('draft', null, id));
    assert.equal(state.actor.base.treasury, s.actor.base.treasury + leg.earnedLeft);
    assert.ok(!receipts.some(r => r.kind === 'first-pay'));
    assert.equal(state.meta.pending.ids.includes(leg.scene.draftInstanceId), !!id);
    const pairs = arcPublic(state).legacy.pairs;
    reject(state, special('legacy', { pairs: [pairs[0], pairs[0]] }));
    const next = play(state, special('legacy', { pairs })).state;
    assert.ok(next.meta.held.every(c => !arcTower(next).base.vaultCards.some(v => v.id === c.id)));
    const entered = play(next, verb('embark', 'tower:22')).state;
    for (const pair of pairs) assert.ok(entered.actor.activeLeg.deck.some(c => c.id === pair.id));
  }
});

test('recall preview matches a real return for fights, pending rewards, events and minigames', () => {
  for (const s of [at('recall'), at('fork', 1), at('rescue'), at('dig-live'), at('cup-live'), at('forge-live')]) {
    const r = arcPublic(s).recall;
    const intent = { type: 'RETURN', legId: r.legId, reason: r.reason, keptIds: r.eligibleIds.slice(0, r.keepCap) };
    reject(s, { ...intent, keptIds: ['fiction'] });
    const { state, receipts } = play(s, intent);
    const close = receipts.find(e => e.kind === 'return').data;
    assert.equal(close.earnedLost, r.lostGold);
    assert.equal(close.hpAfterAid, r.hp);
    assert.equal(close.earnedReturned, r.earned);
    assert.deepEqual(close.keptIds, intent.keptIds);
    const again = play(state, verb('embark', state.meta.nextDepth)).state;
    const scene = again.actor.activeLeg.scene;
    assert.deepEqual(r.next.map(n => [n.row, n.col]), scene.kind === 'map' ?
      towerReachable(arcTower(again)).map(n => [n.r, n.col]) : [[scene.r, scene.col]]);
  }
});

test('ore deploy survives a fork, applies to one opening and can be abandoned', () => {
  const s = at('dig-choice');
  reject(s, verb('pass'));
  assert.equal(play(s, verb('recall')).state.meta.pending, null);
  for (const pick of ['block', 'energy']) {
    const chosen = play(s, special('deploy', { pick })).state;
    assert.ok(chosen.meta.deployment);
    assert.equal(chosen.meta.spent.length, 1);
    const { state, receipts } = play(chosen, verb('select-node', arcPublic(chosen).doors[0].id));
    assert.equal(state.meta.deployment, null);
    assert.deepEqual(state.actor.activeLeg.scene.origin.opening,
      { block: pick === 'block' ? 6 : 0, energy: pick === 'energy' ? 1 : 0, refitId: null });
    assert.equal(receipts.filter(r => r.kind === 'deployed').length, 1);
    reject(state, special('deploy', { pick }));
  }
});
