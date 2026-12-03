import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dispatch, dispatchWithOutcome } from '../../src/engine/index.js';
import { createRun } from '../../src/engine/run.js';
import { replayRun, serializeState } from '../../src/engine/serialize.js';
import { deepFreeze } from '../../src/engine/types.js';
import { commitFeedback, emptyFeedback, needsReveal } from '../../src/ui/feedback.js';
import { outcomePresenter } from '../../src/ui/outcome-view.js';
import { loadRun, saveRun } from '../../src/ui/storage.js';
import { describeConnectionPreview } from '../../src/ui/viewmodel.js';
import { add, altarAt, denseOutcomeCombat, eventAt, floorBlessings, outcomeFixtures } from '../fixtures/outcome.js';
import { chooseBlessing, nodeAt, quickRouteToBoss, select, skip, wait, winQuickFight } from '../helpers.js';

const action = (type, fields) => ({ type, ...fields });
const choice = choiceId => action('CHOOSE_EVENT', { choiceId });
const play = (cardInstanceId, targetId) => action('PLAY_CARD', { cardInstanceId, targetId });
const make = (state, command, alias) => {
  deepFreeze(state);
  const before = serializeState(state);
  const result = dispatchWithOutcome(state, command);
  assert.equal(serializeState(result.state), serializeState(dispatch(state, command)));
  assert.equal(serializeState(state), before);
  if (alias) assert.deepEqual(result, dispatchWithOutcome(state, alias));
  return result;
};
const types = outcome => outcome.facts.map(f => f.operation);

test('receipt calls share dispatch/replay, record the translated action, and never commit previews or rejects', () => {
  const original = createRun({ seed: 's13-replay' });
  const actions = [play('embark-warrior', 'portal-f21'), play('warm-anvil', 'altar'), play('advance', 'f21-r1-n0'), action('END_TURN')];
  const end = actions.reduce((state, command) => make(state, command).state, original);
  assert.equal(serializeState(replayRun(original.seed, actions)), serializeState(end));
  const state = eventAt(21, 'borrowed-mold');
  const old = serializeState(state);
  assert.doesNotMatch(describeConnectionPreview(state, 'hold-clamp', 'event').lineText, /Strike|Defend/);
  assert.throws(() => dispatchWithOutcome(state, play('hold-clamp', 'altar')), /illegal target/);
  assert.equal(serializeState(state), old);
  const result = make(state, choice('hold-clamp'), play('hold-clamp', 'event'));
  assert.deepEqual(result.outcome.action, choice('hold-clamp'));
  assert.deepEqual(result.outcome.source, { floor: 21, nodeId: 'f21-r2-n1', contentId: 'borrowed-mold' });
});

test('both random upgrades and removals identify the resolved copy and printing; only reached HP loss is fatal', () => {
  for (const [floor, event, id, op, loss, gold] of [
    [21, 'borrowed-mold', 'hold-clamp', 'upgrade', 6], [22, 'tinkerers-toll', 'help-dredge', 'upgrade', 5],
    [22, 'tinkerers-toll', 'trade-a-tool', 'remove', 0, 25], [23, 'memory-ledger', 'erase-a-line', 'remove', 8],
  ]) {
    const before = eventAt(floor, event);
    if (op === 'remove') before.deck.forEach(card => { card.upgraded = true; });
    const { state, outcome } = make(before, choice(id), play(id, 'event'));
    assert.deepEqual(types(outcome), [...(loss ? ['lose-hp'] : []), op, ...(gold ? ['gold'] : [])]);
    const result = outcome.facts.find(f => f.operation === op);
    const original = before.deck.find(card => card.id === result.cardInstanceId);
    assert.ok(before.deck.filter(card => card.cardId === result.cardId).length >= 1);
    assert.equal(original.cardId, result.cardId);
    assert.equal(original.upgraded, result.upgraded);
    assert.equal(result.identity, 'random');
    assert.equal(state.deck.find(card => card.id === result.cardInstanceId)?.upgraded, op === 'upgrade' ? result.afterUpgraded : undefined);
    assert.equal(needsReveal(outcome), true);
    if (loss) assert.deepEqual(outcome.facts[0], { operation: 'lose-hp', before: before.player.hp, after: before.player.hp - loss });
  }
  const { defeat } = outcomeFixtures();
  const ended = make(defeat, choice('hold-clamp'));
  assert.equal(ended.state.phase, 'defeat');
  assert.deepEqual(ended.outcome.facts, [{ operation: 'lose-hp', before: 4, after: 0 }]);
  assert.equal(needsReveal(ended.outcome), false);
  assert.equal(outcomePresenter(ended.state, 'en').defeat(ended.outcome), 'Hold the Clamp · HP 4 → 0');
  const rolledBack = eventAt(21, 'borrowed-mold');
  rolledBack.deck.forEach(card => { card.upgraded = true; });
  const start = serializeState(rolledBack);
  assert.throws(() => dispatchWithOutcome(rolledBack, choice('hold-clamp')), /no upgradeable/);
  assert.equal(serializeState(rolledBack), start);
});

test('all four random relic choices, duplicate relic, compound curse, capped heal, and fatal relic choice', () => {
  for (const [floor, event, id, ops] of [
    [21, 'borrowed-mold', 'take-the-shackle', ['relic', 'card']], [21, 'ash-toll', 'pay-toll', ['gold', 'relic']],
    [22, 'tinkerers-toll', 'buy-the-kit', ['gold', 'relic']], [23, 'astral-orrery', 'claim-the-lens', ['lose-hp', 'relic']],
  ]) {
    const before = eventAt(floor, event);
    before.relics.push(...before.registry.find(pack => pack.floor === floor).pools.relics.map(def => def.id));
    const { state, outcome } = make(before, choice(id), play(id, 'event'));
    assert.deepEqual(types(outcome), ops);
    const relic = outcome.facts.find(f => f.operation === 'relic');
    assert.deepEqual(relic, { operation: 'relic', modifierId: state.relics.at(-1), identity: 'random', count: 2,
      modifierFloor: floor, scope: 'run' });
    assert.equal(needsReveal(outcome), true);
    if (id === 'take-the-shackle') assert.equal(outcome.facts.at(-1).cardId, 'iron-shackle');
  }
  const before = eventAt(23, 'astral-orrery');
  const capped = make({ ...before, player: { ...before.player, hp: 78 } }, choice('bathe-in-light'));
  assert.deepEqual(capped.outcome.facts, [{ operation: 'heal', before: 78, after: 80 }]);
  assert.deepEqual(types(make({ ...before, player: { ...before.player, hp: 9 } }, choice('claim-the-lens')).outcome), ['lose-hp']);
});

test('deterministic choices, scope, rest/smith/shop services, and silent navigation', () => {
  const altar = altarAt(21);
  const { outcome: blessing } = make(altar, action('CHOOSE_BLESSING', { blessingId: 'stoked-hearth' }), play('stoked-hearth', 'altar'));
  assert.deepEqual(types(blessing), ['blessing', 'card']);
  assert.equal(blessing.facts[0].scope, 'floor');
  const v = outcomePresenter(altar, 'en');
  assert.match(v.summary(blessing).text, /This floor.*Permanent card/);
  assert.doesNotMatch(v.summary(blessing).text, /Block/);
  const sign = make(eventAt(23, 'memory-ledger'), choice('sign-the-ledger'));
  assert.match(outcomePresenter(sign.state, 'en').summary(sign.outcome).text, /Greed Debt · Curse/);
  assert.equal(needsReveal(sign.outcome), false);
  const ash = eventAt(21, 'ash-toll');
  const mid = make(ash, choice('walk-on'));
  assert.deepEqual(mid.outcome.facts, []);
  const shop = select({ ...mid.state, player: { ...mid.state.player, gold: 600 } }, 'f21-r3-n1');
  let purchased = make(shop, action('BUY_CARD', { cardId: shop.scene.cards[0].id }));
  assert.deepEqual(types(purchased.outcome), ['gold', 'card']);
  assert.equal(purchased.outcome.facts[0].before - purchased.outcome.facts[0].after, shop.scene.cards[0].price);
  purchased = make(purchased.state, action('BUY_RELIC', { relicId: shop.scene.relics[0].id }));
  assert.deepEqual(types(purchased.outcome), ['gold', 'relic']);
  assert.equal(purchased.outcome.facts[1].identity, 'chosen');
  const picker = make(purchased.state, action('REMOVE_CARD'));
  assert.deepEqual(picker.outcome.facts, []);
  assert.deepEqual(make(picker.state, action('CANCEL_SELECTION')).outcome.facts, []);
  const removal = make(picker.state, action('REMOVE_CARD', { cardInstanceId: shop.deck[0].id }));
  assert.equal(removal.outcome.facts[0].before - removal.outcome.facts[0].after, 75);
  const leave = make(removal.state, action('LEAVE_SHOP'));
  assert.deepEqual(leave.outcome.facts, []);
  const rest = select(dispatch(select(leave.state, 'f21-r4-n0'), choice('walk-on')), 'f21-r5-n0');
  const full = make(rest, action('REST'));
  assert.equal(v.summary(full.outcome).text, 'Already at full HP');
  const heal = make({ ...rest, player: { ...rest.player, hp: 70 } }, action('REST'));
  assert.deepEqual(heal.outcome.facts, [{ operation: 'heal', before: 70, after: 80 }]);
  const smith = make(rest, action('SMITH'));
  assert.deepEqual(smith.outcome.facts, []);
  const smithDone = make(smith.state, action('SMITH', { cardInstanceId: rest.deck[0].id }));
  assert.match(v.summary(smithDone.outcome).text, /Upgraded · Strike → Strike\+/);
});

test('Treasure, Elite, Boss rewards already grant once; both altar arrivals recover and expire named floor blessings', () => {
  const { treasure } = outcomeFixtures();
  const grant = make(treasure, action('OPEN_TREASURE'), play('open', 'chest'));
  assert.deepEqual(types(grant.outcome), ['gold', 'relic']);
  assert.equal(needsReveal(grant.outcome), false);
  assert.equal(grant.state.player.gold - treasure.player.gold, grant.state.scene.gold);
  const leave = make(grant.state, action('SKIP_REWARD'));
  assert.deepEqual(leave.outcome.facts, []);
  assert.deepEqual(leave.state.relics, grant.state.relics);
  const afterNormal = skip(winQuickFight(select(chooseBlessing(altarAt(21), 'warm-anvil'), 'f21-r1-n0')));
  const afterEvent = dispatch(select(afterNormal, 'f21-r2-n1'), choice(
    afterNormal.graph.nodes.find(n => n.id === 'f21-r2-n1').contentId === 'borrowed-mold' ? 'sell-scrap' : 'walk-on'));
  const elite = select(afterEvent, 'f21-r3-n0');
  const finish = state => {
    const fight = { ...state, combat: structuredClone(state.combat) };
    const attack = fight.combat.hand.find(card => card.cardId === 'strike') ?? fight.combat.drawPile.find(card => card.cardId === 'strike');
    if (!fight.combat.hand.includes(attack)) {
      fight.combat.discardPile.push(fight.combat.hand.pop());
      fight.combat.hand.push(...fight.combat.drawPile.splice(fight.combat.drawPile.indexOf(attack), 1));
    }
    return make(fight, play(attack.id, 'enemy-1'));
  };
  assert.deepEqual(types(finish(elite).outcome), ['gold', 'relic']);
  let altar = altarAt(21);
  for (const floor of [21, 22, 23]) {
    const id = floorBlessings[floor - 21];
    const { state: reward, outcome } = finish(quickRouteToBoss(altar, id));
    assert.equal(reward.phase, 'reward');
    assert.deepEqual(types(outcome), ['gold', 'relic']);
    assert.equal(needsReveal(outcome), false);
    const arrival = make({ ...reward, player: { ...reward.player, hp: 30 } }, action('TAKE_REWARD', { cardId: reward.scene.cardIds[0] }));
    assert.deepEqual(arrival.state.relics, reward.relics);
    if (floor < 23) {
      assert.equal(arrival.state.floor, floor + 1);
      assert.deepEqual(types(arrival.outcome), ['card', 'floor-recovery', 'blessing-expired']);
      assert.deepEqual(arrival.outcome.facts[1], { operation: 'floor-recovery', before: 30, after: 55 });
      assert.equal(arrival.outcome.facts[2].modifierId, id);
    } else {
      assert.equal(arrival.state.phase, 'victory');
      assert.deepEqual(types(arrival.outcome), ['card']);
    }
    altar = arrival.state;
  }
});

test('combat records hook timings and copies, real HP before/after even when offset, and fatal short circuit', () => {
  const map = chooseBlessing(altarAt(21), 'warm-anvil');
  map.relics.push('lodged-rivet', 'lodged-rivet', 'safety-valve', 'emberspoon', 'emberspoon');
  const nodeId = nodeAt(map, 1, 'combat');
  const start = make(map, action('SELECT_NODE', { nodeId }), play('advance', nodeId));
  assert.deepEqual(start.outcome.facts.map(f => [f.source.id, f.source.copy, f.source.timing]), [
    ['lodged-rivet', 1, 'onCombatStart'], ['lodged-rivet', 2, 'onCombatStart'],
    ['warm-anvil', 1, 'onCombatStart'], ['safety-valve', 1, 'onTurnStart'],
  ]);
  const dense = denseOutcomeCombat();
  dense.combat.modifiers.unshift(...map.registry[1].pools.relics.filter(r => r.id === 'emberspoon'));
  dense.player.hp = dense.combat.player.hp = 79;
  const { state, outcome } = make(dense, action('END_TURN'));
  assert.equal(state.player.hp, 75);
  assert.deepEqual(outcome.facts.filter(f => ['heal', 'lose-hp'].includes(f.operation)).map(f => [f.source.id, f.before, f.after]),
    [['emberspoon', 79, 80], ['cinder-burn', 80, 78], ['cinder-burn', 78, 76], ['greed-debt', 76, 75]]);
  assert.equal(outcomePresenter(state, 'en').summary(outcome).text, 'Burn ×2: −4 HP');
  const fatal = denseOutcomeCombat();
  fatal.player.hp = fatal.combat.player.hp = 1;
  const committed = make(fatal, action('END_TURN'));
  assert.equal(committed.state.combat, null);
  assert.deepEqual(types(committed.outcome), ['block', 'lose-hp']);
  assert.equal(outcomePresenter(committed.state, 'en').defeat(committed.outcome), 'Burn · HP 1 → 0');
});

test('a hidden trigger that wins a fight survives combat cleanup beside the actual spoils', () => {
  const altar = altarAt(21, pack => {
    pack.topology.slots.combat = [pack.pools.enemies.normal[0].id];
    pack.pools.relics.find(relic => relic.id === 'emberspoon').hooks.onTurnEnd = [
      { type: 'heal', amount: 4 }, { type: 'attack', amount: 8, target: 'all-enemies' },
    ];
  });
  const map = chooseBlessing(altar, 'warm-anvil');
  map.relics.push('emberspoon');
  map.player.hp = 78;
  const combat = select(map, 'f21-r1-n0');
  const { state, outcome } = make(combat, action('END_TURN'));
  assert.equal(state.phase, 'reward');
  assert.equal(state.combat, null);
  assert.deepEqual(types(outcome), ['heal', 'enemy-hp', 'gold']);
  assert.deepEqual(outcome.facts[0], { operation: 'heal', source: {
    kind: 'relic', id: 'emberspoon', scope: 'run', timing: 'onTurnEnd', copy: 1,
  }, before: 78, after: 80 });
  assert.equal(outcomePresenter(state, 'en').summary(outcome).text, 'Emberspoon · HP 78 → 80 (+2)');
  assert.equal(needsReveal(outcome), false);
});

test('Burn, Dazed and Slag Gunk record insertion before reshuffle and hand overflow, no pile order', () => {
  for (const [cardId, requested, actual] of [['cinder-burn', 'discardPile', 'discardPile'],
    ['dazed', 'discardPile', 'discardPile'], ['slag-gunk', 'hand', 'discardPile'], ['slag-gunk', 'drawPile', 'drawPile']]) {
    const altar = altarAt(21, pack => {
      pack.topology.slots.combat = [pack.pools.enemies.normal[0].id];
      pack.pools.enemies.normal[0].enemies[0].intents = [{ ...wait, type: 'mixed', effects: [{ type: 'add-card', cardId, pile: requested }] }];
    });
    const map = chooseBlessing(altar, 'warm-anvil');
    const battle = select(map, 'f21-r1-n0');
    battle.combat.player.drawPerTurn = 1;
    battle.combat.player.maxHandSize = 1;
    battle.combat.cards.find(card => card.id === 'strike').flags.retain = true;
    const strike = battle.deck.find(card => card.cardId === 'strike');
    battle.combat.hand = requested === 'hand' ? [strike] : [];
    battle.combat.drawPile = [];
    battle.combat.discardPile = [];
    const { state, outcome } = make(battle, action('END_TURN'));
    assert.equal(state.combat[requested === 'hand' ? 'discardPile' : 'hand'][0].cardId, cardId);
    assert.deepEqual(outcome.facts, [{ operation: 'inject', cardId, upgraded: false, cardInstanceId: 'temp-1', pile: actual,
      source: { kind: 'enemy', id: 'slag-runner', enemyInstanceId: 'enemy-1' } }]);
  }
});

test('envelope binds unread facts to the snapshot, is atomic, bounded, and drops only corrupt feedback', () => {
  const { remove } = outcomeFixtures();
  const { state, outcome } = make(remove, choice('erase-a-line'));
  let saved, writes = 0;
  const storage = { setItem(key, value) { writes++; saved = value; }, getItem: () => saved };
  const feedback = commitFeedback(emptyFeedback(), outcome);
  assert.ok(saveRun(storage, state, [], feedback));
  assert.equal(writes, 1);
  const envelope = JSON.parse(saved);
  assert.deepEqual(Object.keys(envelope), ['revision', 'snapshot', 'history', 'feedbackV1']);
  assert.equal(typeof envelope.revision, 'string');
  assert.equal(envelope.snapshot, serializeState(state));
  assert.deepEqual(loadRun(storage).feedback, feedback);
  for (const corrupt of [undefined, {}, { ...envelope.feedbackV1, snapshotKey: 'bad' },
    { ...envelope.feedbackV1, pendingId: 2 }, { ...envelope.feedbackV1, recent: [{ ...feedback.recent[0], facts: [{ text: 'English' }] }] }]) {
    saved = JSON.stringify({ ...envelope, feedbackV1: corrupt });
    assert.deepEqual(loadRun(storage), { state, history: [] });
  }
  const mismatch = { ...state, player: { ...state.player, gold: state.player.gold + 1 } };
  saved = JSON.stringify({ ...envelope, snapshot: serializeState(mismatch) });
  assert.deepEqual(loadRun(storage), { state: mismatch, history: [] });
  let bounded = feedback;
  for (let i = 0; i < 22; i++) bounded = commitFeedback(bounded, outcome);
  assert.equal(bounded.recent.length, 20);
  assert.equal(bounded.recent[0].id, bounded.pendingId);
  assert.equal(commitFeedback(feedback, { destination: { phase: 'base' } }).recent.length, 0);
});
