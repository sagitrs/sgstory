import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getEnemyIntent } from '../../src/engine/effects.js';
import { createRng } from '../../src/engine/rng.js';
import { deepFreeze } from '../../src/engine/types.js';
import {
  carriedEraHP, endEraTurn, inspectEraPlay, makeEraAssist, playEraCard, previewEraPlay, startEraCombat,
} from '../../src/engine/world-era-combat.js';
import {
  carriedTowerHP, endTowerTurn, inspectTowerPlay, playTowerCard, previewTowerEndTurn, previewTowerPlay, resolveTowerCardDef,
  startTowerCombat, towerModifiers,
} from '../../src/engine/tower-combat.js';
import { BLUEPRINT, CLASP, FREQUENCY_JAM } from '../../src/worlds/era-items.js';
import { getHeroClass } from '../../src/worlds/heroes.js';
import { masterworkLoanFace, TOWER_CARDS, TOWER_CURSES, TOWER_RELICS, TOWER_STATUSES } from '../../src/worlds/tower-keywords.js';
import { eraFightAction } from '../fixtures/world-era-policy.js';

const node = { world: 'kiln', star: 3, r: 2, col: 0 };
const target = 'enemy-1';
const status = (status, amount, target = 'self') => ({ type: 'status', status, amount, target });
const attack = (amount, hits = 1) => ({ type: 'attack', amount, hits });
const draw = amount => ({ type: 'draw', amount });
const inject = (cardId, pile = 'hand', amount = 1) => ({ type: 'add-card', cardId, pile, amount });
const intent = (...effects) => ({ type: effects.length ? 'mixed' : 'wait', name: 'Intent', effects });
const enemy = (overrides = {}) => ({ id: 'slag-runner', name: 'Test foe', maxHp: 1000, intents: [intent()], ...overrides });
const hook = hooks => ({ id: 'test-hook', name: 'Test hook', hooks });
const skill = (id, effects = [], overrides = {}) => ({ id, name: id, type: 'skill', cost: 0, rarity: 'common',
  targetMode: 'self', effects, ...overrides });
const instance = (cardId, i, extra = {}) => ({ id: `card-${i + 1}`, cardId, upgraded: false, ...extra });
const deckOf = (...cards) => cards.map((card, i) => typeof card === 'string' ? instance(card, i) : instance(card.cardId, i, card));
const start = (deck, { state = {}, enemies = [enemy()], summons, ...options } = {}) => startTowerCombat(
  { heroId: 'warrior', seed: 17, hp: 80, maxHP: 80, items: [], deck, ...state }, node,
  { id: 'fixture', enemies, summons }, { player: { drawPerTurn: 10 }, ...options },
);
const idOf = (fight, cardId) => {
  const card = fight.combat.hand.find(card => card.cardId === cardId);
  assert.ok(card, `${cardId} not in hand`);
  return card.id;
};
const play = (fight, cardId, targetId, items, record) => playTowerCard(fight, idOf(fight, cardId), targetId, items, record);
const preview = (fight, cardId, targetId, items) => previewTowerPlay(fight, idOf(fight, cardId), targetId, items);
const player = fight => fight.combat.player;
const foe = fight => fight.combat.enemies[0];
const H = fight => fight.tower.hpLossCount;
const piles = combat => [combat.hand, combat.drawPile, combat.discardPile, combat.exhaustPile, combat.powers].flat();
const curseCount = (fight, cardId) => piles(fight.combat).filter(card => card.cardId === cardId).length;
const orderHand = (fight, ids) => {
  const hand = fight.combat.hand;
  assert.equal(hand.length, ids.length);
  fight.combat.hand = ids.map(id => {
    const card = hand.find(card => card.id === id);
    assert.ok(card, id);
    return card;
  });
};

const eraFields = ({ tower, ...rest }) => rest;
const pick = (source, keys) => Object.fromEntries(keys.map(key => [key, source[key]]));

test('zero-keyword parity: complete Era snapshots, previews and records at every seeded Warrior/Rogue step', () => {
  const covered = new Set();
  for (const heroId of ['warrior', 'rogue']) {
    const hero = getHeroClass(heroId);
    for (const seed of [0, 1, 42, 'tower', 98765, 123456789]) {
      const dangerous = seed === 0 || seed === 1;
      const state = deepFreeze({ heroId, seed, hp: dangerous ? 15 : hero.maxHp, maxHP: hero.maxHp,
        items: [CLASP, BLUEPRINT, 'spark-file', 'return-spring', 'double-bottom'],
        deck: [...hero.starterDeck, ...deckOf(FREQUENCY_JAM.id, 'greed-debt', ...(heroId === 'warrior' ?
          ['blade-flurry', 'war-drum', 'iron-skin', 'riposte'] : ['dagger-flurry', 'venom-blade', 'backstab', 'acrobatics']))
          .map(card => ({ ...card, id: `extra-${card.id}` }))] });
      const encounter = deepFreeze({ id: 'test-era', enemies: [enemy({ maxHp: dangerous ? 99 : 42,
        randomStart: true, statuses: { thorns: 1, poison: 2 }, intents: [intent(attack(dangerous ? 10 : 4, 2)),
          intent(attack(3), status('poison', 3, 'target'), inject('cinder-burn', 'discardPile'))] }),
      enemy({ id: 'torg', maxHp: 21, intents: [intent({ type: 'summon', enemyId: 'battered-guard' }, attack(3))] })],
      summons: [enemy({ id: 'battered-guard', maxHp: 6, randomStart: true, intents: [intent(), intent(attack(2))] })] });
      const assistDef = makeEraAssist('ironback-toll', { id: 'ironback', aidSide: 'order', name: { en: 'Ironback' } });
      const options = { visit: 'v1', targetId: 'test-era', assistDef };
      let eraLog = [], towerLog = [];
      const recordEra = entry => eraLog.push(entry), recordTower = entry => towerLog.push(entry);
      let era = startEraCombat(state, node, encounter, options, recordEra);
      let tower = startTowerCombat(state, node, encounter, options, recordTower);
      assert.deepEqual(eraFields(tower), era);
      assert.deepEqual(towerLog, eraLog);
      assert.equal(era.combat.hand[0].id, assistDef.id);
      for (let step = 0; era.combat.phase === 'player' && step < 120; step++) {
        eraLog = []; towerLog = [];
        const jam = era.combat.hand.find(card => card.cardId === FREQUENCY_JAM.id);
        const jamPlan = jam && inspectEraPlay(era, jam.id, target, state.items);
        if (jam) {
          for (const choice of [target, 'enemy-2', null]) {
            const base = inspectEraPlay(era, jam.id, choice, state.items);
            assert.deepEqual(pick(inspectTowerPlay(tower, jam.id, choice, state.items), Object.keys(base)), base);
          }
        }
        const assist = era.combat.hand.find(card => card.id === assistDef.id);
        const action = jamPlan && !jamPlan.reason ? { cardInstanceId: jam.id, targetId: target } : assist ?
          { cardInstanceId: assist.id, targetId: 'player' } : eraFightAction({ scene: era, items: state.items });
        const { cardInstanceId: id, targetId } = action;
        if (id) {
          const baseline = previewEraPlay(era, id, targetId, state.items);
          const trace = previewTowerPlay(tower, id, targetId, state.items);
          assert.deepEqual(pick(trace, Object.keys(baseline)), baseline);
          if (baseline.claspBlock) covered.add(`clasp-${baseline.claspBlock}`);
          if (baseline.stun) covered.add('jam');
          if (id === assistDef.id && trace.draw) covered.add('assist-draw');
          if (trace.recoil?.blocked || trace.recoil?.hpLoss) covered.add('thorns');
          era = playEraCard(era, id, targetId, state.items, recordEra);
          tower = playTowerCard(tower, id, targetId, state.items, recordTower);
        } else {
          const before = era.combat;
          era = endEraTurn(era, recordEra);
          tower = endTowerTurn(tower, recordTower);
          if (before.enemies[0].hp > era.combat.enemies[0].hp && before.enemies[0].statuses.poison) covered.add('poison');
          if (before.enemies.length < era.combat.enemies.length) covered.add('summon');
        }
        assert.deepEqual(eraFields(tower), era, `${heroId}/${seed}/${step}`);
        assert.deepEqual(towerLog, eraLog, `${heroId}/${seed}/${step} records`);
      }
      assert.notEqual(era.combat.phase, 'player');
      covered.add(era.combat.phase);
      assert.equal(carriedTowerHP(state.hp, tower.combat), carriedEraHP(state.hp, era.combat));
    }
  }
  for (const key of ['clasp-4', 'clasp-8', 'jam', 'assist-draw', 'thorns', 'poison', 'summon', 'victory', 'defeat']) {
    assert.ok(covered.has(key), `parity never exercised ${key}`);
  }
});

test('definitions, relic hooks and status caps are frozen and separate from Era', () => {
  assert.equal(TOWER_CARDS.length, 13);
  assert.deepEqual(TOWER_CURSES.map(def => def.id), ['overheat', 'pain', 'doubt']);
  assert.ok(Object.isFrozen(TOWER_CARDS[0].upgrade.effects[0]));
  assert.ok(Object.isFrozen(TOWER_STATUSES['temper-plate']));
  assert.notEqual(TOWER_STATUSES['temper-plate'].icon, 'MET');
  assert.notEqual(TOWER_STATUSES['temper-plate']['zh-CN'], '金');
  assert.ok(TOWER_RELICS.every(relic => Object.isFrozen(relic.hooks)));
  assert.deepEqual(towerModifiers([BLUEPRINT, 'cork-bracer']).map(def => def.id), [BLUEPRINT, 'cork-bracer']);
});

test('Temper Plate is capped, decays independently of Iron Skin and gives flat Block for both owners', () => {
  let fight = start(deckOf({ cardId: 'scale-fold', upgraded: true }, 'iron-skin'), {
    modifiers: [hook({ onCombatStart: [{ type: 'retain-block' }, status('weak', 2), status('dexterity', 5), status('frail', 3)] })],
    enemies: [enemy({ statuses: { 'temper-plate': 2, dexterity: 99, frail: 4 } })],
  });
  fight = play(play(fight, 'scale-fold'), 'iron-skin');
  assert.equal(player(fight).block, 8, 'normal card Block uses Dex and Frail');
  assert.equal(player(fight).statuses.metallicize, 2);
  for (const plate of [3, 2, 1]) {
    const before = player(fight).block;
    const trace = previewTowerEndTurn(fight);
    assert.equal(trace.temperPlateBlock, plate);
    assert.equal(trace.blockAfter, before + plate + 2);
    fight = endTowerTurn(fight);
    assert.equal(player(fight).block, before + plate + 2);
    assert.equal(player(fight).statuses['temper-plate'], plate > 1 ? plate - 1 : undefined);
    assert.equal(player(fight).statuses.metallicize, 2);
    assert.equal(foe(fight).block, Math.max(0, plate - 1));
  }
  let capped = start(deckOf('scale-fold', 'scale-fold'), { modifiers: [hook({ onCombatStart: [status('temper-plate', 5)] })] });
  capped = play(play(capped, 'scale-fold'), 'scale-fold');
  assert.equal(player(capped).statuses['temper-plate'], 6);
});

test('Temper picks the first eligible instance IDs, excludes non-candidates, and survives a shuffle', () => {
  const assistDef = skill('battle-guest', [], { flags: { innate: true, exhaust: true }, upgrade: { cost: 0 } });
  const deck = deckOf({ cardId: 'proofing-hammer', upgraded: true }, 'iron-shackle',
    { cardId: 'strike', id: 'training-test', temporary: true }, FREQUENCY_JAM.id, { cardId: 'defend', upgraded: true },
    'defend', { cardId: 'thousand-forge-chisel', forgeRank: 2 }, 'scale-fold', { cardId: 'strike', id: 'train-1' });
  let fight = start(deck, { assistDef, state: { items: ['thin-anvil-plate'] } });
  orderHand(fight, ['card-1', 'card-2', 'training-test', 'train-1', 'battle-guest', 'card-4', 'card-5', 'card-7', 'card-6', 'card-8']);
  deepFreeze(fight);
  const projected = preview(fight, 'proofing-hammer');
  assert.deepEqual(projected.temperTargets, ['card-7', 'card-6']);
  assert.equal(projected.draw, 0);
  assert.equal(projected.blockGain, 10);
  let forged = play(fight, 'proofing-hammer');
  assert.deepEqual(forged.tower.temperUpgrades, projected.temperTargets);
  assert.equal(player(forged).block, 10);
  assert.equal(forged.combat.hand.find(card => card.id === 'card-6').upgraded, false);
  assert.equal(preview(forged, 'defend').blockGain, 8);
  assert.equal(preview(forged, 'thousand-forge-chisel', target).masterworkRemaining, 3);
  assert.equal(preview(forged, 'thousand-forge-chisel', target).targets[0].damagePerHit, 17);
  forged = endTowerTurn(forged);
  assert.notDeepEqual(forged.combat.rng, fight.combat.rng);
  assert.deepEqual(preview(forged, 'proofing-hammer').temperTargets, ['card-8']);
  forged = play(forged, 'proofing-hammer');
  assert.equal(player(forged).block, 7);
  assert.equal(preview(forged, 'thousand-forge-chisel', target).masterworkRemaining, 3);
  assert.deepEqual(forged.tower.usedRelics, ['thin-anvil-plate']);
  assert.equal(deck[6].forgeRank, 2);
});

test('Thin Anvil Plate does not fire or spend its use if Temper changes nothing', () => {
  const source = skill('make-defend', [inject('defend')]);
  let fight = start(deckOf('proofing-hammer', source.id), { cards: [source], state: { items: ['thin-anvil-plate'] } });
  fight = play(fight, 'proofing-hammer');
  assert.deepEqual(fight.tower.usedRelics, []);
  assert.equal(player(fight).block, 5);
  fight = endTowerTurn(play(fight, source.id));
  assert.equal(preview(fight, 'proofing-hammer').blockGain, 8);
  assert.equal(player(play(fight, 'proofing-hammer')).block, 8);
});

test('Masterwork ranks 0, 1, 2, 3, 9, 50 have uncapped charges but capped bonus; Lv2 loans preserve vault rank', () => {
  for (const forgeRank of [0, 1, 2, 3, 9, 50]) {
    const original = deepFreeze(instance('thousand-forge-chisel', 0, { forgeRank }));
    assert.equal(masterworkLoanFace(original, 0), null);
    assert.equal(masterworkLoanFace(original, 1), null);
    assert.deepEqual(masterworkLoanFace(original, 3), original);
    const base = start([masterworkLoanFace(original, 2)]);
    assert.equal(preview(base, original.cardId, target).targets[0].damagePerHit, 11);
    assert.equal(resolveTowerCardDef(base, base.combat.hand[0]).masterworkRemaining, 0);
    let fight = start([original]);
    for (let played = 0; played <= forgeRank; played++) {
      const damage = played < forgeRank ? 11 + Math.min(6, 2 * forgeRank) : 11;
      const trace = preview(fight, original.cardId, target);
      assert.equal(trace.targets[0].damagePerHit, damage);
      assert.equal(trace.masterworkRemaining, forgeRank - played);
      assert.equal(trace.masterworkRemainingAfter, Math.max(0, forgeRank - played - 1));
      const before = foe(fight).hp;
      const hit = play(fight, original.cardId, target);
      assert.equal(foe(hit).hp, before - damage);
      assert.equal(hit.tower.masterworkChargesUsed[original.id] ?? 0, Math.min(forgeRank, played + 1));
      fight = endTowerTurn(hit);
    }
    assert.equal(original.forgeRank, forgeRank);
  }
});

test('Overheat drains on a real draw only, exhausts, clamps at zero and never carries debt', () => {
  const drawer = skill('draw-hook', [draw(1)], { cost: 1 });
  const defs = [drawer];
  const make = (pile, extra = {}) => start(deckOf(drawer.id), { cards: defs,
    modifiers: [hook({ onCombatStart: [inject('overheat', pile)] })], player: { drawPerTurn: 1, ...extra } });
  // A played draw reaches the injected card after the opening draw takes the first card.
  const drawn = make('drawPile');
  assert.equal(drawn.combat.hand[0].cardId, 'draw-hook');
  const frozen = deepFreeze(drawn);
  const visible = preview(frozen, drawer.id);
  assert.equal(visible.draw, 1);
  assert.equal(visible.player.energyAfter, 2, 'no hidden draw reaction in a preview');
  const blank = structuredClone(frozen);
  blank.combat.drawPile[0].cardId = drawer.id;
  assert.deepEqual(preview(blank, drawer.id), visible);
  assert.deepEqual(previewTowerEndTurn(blank), previewTowerEndTurn(frozen));
  const committed = play(frozen, drawer.id);
  assert.equal(player(committed).energy, 1);
  assert.equal(curseCount(committed, 'overheat'), 1);
  const ended = endTowerTurn(committed);
  assert.equal(ended.combat.exhaustPile[0].cardId, 'overheat');
  assert.equal(player(ended).energy, 3);
  assert.equal(player(make('hand')).energy, 3);
  const overflow = make('hand', { maxHandSize: 1 });
  assert.equal(player(overflow).energy, 3);
  assert.equal(overflow.combat.discardPile[0].cardId, drawer.id, 'directly generated Overheat filled the hand');
  const discardOnly = make('drawPile', { maxHandSize: 0 });
  assert.equal(player(endTowerTurn(discardOnly)).energy, 3);
  // A genuine overflow: start draw 2 into a single slot; the second card is Overheat.
  const full = start(deckOf(drawer.id), { cards: defs, player: { drawPerTurn: 2, maxHandSize: 1 },
    modifiers: [hook({ onCombatStart: [inject('overheat', 'drawPile')] })] });
  assert.equal(full.combat.discardPile[0].cardId, 'overheat');
  assert.equal(player(full).energy, 3);
  const zero = play(make('drawPile', { maxEnergy: 1 }), drawer.id);
  assert.equal(player(zero).energy, 0);
  assert.equal(player(endTowerTurn(zero)).energy, 1);
});

test('assist reservation swaps a generated Overheat without triggering a draw reaction', () => {
  const assistDef = skill('test-assist');
  const fight = start([], { assistDef, player: { drawPerTurn: 0, maxHandSize: 1 },
    modifiers: [hook({ onCombatStart: [inject('overheat')] })] });
  assert.deepEqual(fight.combat.hand.map(card => card.cardId), [assistDef.id]);
  assert.deepEqual(fight.combat.drawPile.map(card => card.cardId), ['overheat']);
  assert.equal(player(fight).energy, 3);
});

test('Energy caps, offsets, reset order, relic bonus and no carried Energy debt', () => {
  const flux = skill('flux', [status('energized', 99), status('overload', 99)]);
  const open = hook({ onCombatStart: [status('energized', 99), status('overload', 1)], onTurnStart: [{ type: 'energy', amount: 1 }] });
  let fight = start(deckOf(flux.id, 'dew-reservoir', { cardId: 'snatch-the-tide', upgraded: true }), {
    cards: [flux], state: { items: [BLUEPRINT, 'twin-chamber-pod'] }, modifiers: [open], player: { maxEnergy: 5, drawPerTurn: 5 },
  });
  assert.equal(player(fight).energy, 8, 'clamped base 6, then opening relic and normal hook Energy');
  assert.deepEqual(player(fight).statuses, {});
  assert.equal(player(fight).block, 4);
  fight = play(play(play(fight, 'snatch-the-tide'), 'dew-reservoir'), flux.id);
  assert.equal(player(fight).energy, 9);
  assert.deepEqual(player(fight).statuses, { energized: 3, overload: 3 });
  assert.deepEqual(pick(previewTowerEndTurn(fight), ['nextTurnEnergy', 'energized', 'overload', 'offsetBlock']),
    { nextTurnEnergy: 6, energized: 3, overload: 3, offsetBlock: 0 });
  fight = endTowerTurn(fight);
  assert.deepEqual(player(fight).statuses, {});
  assert.equal(player(fight).energy, 6);
  assert.equal(player(fight).block, 0);
  const fresh = start(deckOf('defend'));
  assert.deepEqual(player(fresh).statuses, {});
  assert.equal(player(fresh).energy, 3);
  const low = start(deckOf('defend'), { modifiers: [hook({ onCombatStart: [status('overload', 3)] })],
    player: { maxEnergy: 1, drawPerTurn: 1 } });
  assert.equal(player(low).energy, 0);
  const laterOffset = play(start(deckOf(flux.id), { cards: [flux], state: { items: ['twin-chamber-pod'] } }), flux.id);
  assert.equal(previewTowerEndTurn(laterOffset).offsetBlock, 4);
  assert.equal(player(endTowerTurn(laterOffset)).block, 4);
});

test('Blood Cost is atomic, skips zero/unplayable cards, ignores Block and uses upgraded effective cost', () => {
  let fight = start(deckOf('borrow-the-vein', 'snatch-the-tide', 'canopy-ebb', 'wellbottom-echo',
    { cardId: 'watchmans-clapper', upgraded: true }), { modifiers: [hook({ onCombatStart: [inject('doubt'), { type: 'block', amount: 20 }] })] });
  fight = play(play(fight, 'borrow-the-vein'), 'snatch-the-tide');
  assert.equal(player(fight).statuses['blood-cost'], 1);
  assert.equal(preview(fight, 'doubt').reason, 'Card is unplayable');
  const before = structuredClone(fight);
  deepFreeze(fight);
  assert.equal(preview(fight, 'wellbottom-echo').reason, 'Illegal target'); // cancelled selection
  assert.equal(preview(fight, 'wellbottom-echo', 'enemy-99').reason, 'Illegal target');
  assert.throws(() => play(fight, 'wellbottom-echo', 'enemy-99'), /Illegal target/);
  const twelve = preview(fight, 'canopy-ebb');
  assert.equal(twelve.mode, 'normal');
  assert.equal(twelve.cost, 0);
  assert.deepEqual(twelve.hpCostBreakdown, { bloodHp: 12, selfHp: 0, painHp: 0, hpBefore: 80, hpAfter: 68, blockedByLethal: false });
  assert.equal(preview(fight, 'wellbottom-echo', target).hpCostBreakdown.bloodHp, 15);
  assert.equal(preview(fight, 'watchmans-clapper').hpCostBreakdown.bloodHp, 3);
  assert.deepEqual(fight, before);
  const paid = play(fight, 'wellbottom-echo', target);
  assert.deepEqual([player(paid).hp, player(paid).block, player(paid).energy, H(paid)], [65, 20, 4, 1]);
  assert.equal(player(paid).statuses['blood-cost'], undefined);
  assert.equal(foe(paid).statuses.weak, 2);
  const expired = endTowerTurn(fight);
  assert.equal(player(expired).statuses['blood-cost'], undefined);
  assert.equal(H(expired), 0);
});

test('Stance is a once-per-instance discard fallback, not an Attack or a main effect', () => {
  const deck = deckOf('wellbottom-echo', 'wellbottom-echo', 'canopy-ebb');
  let fight = start(deck);
  const trace = previewTowerPlay(fight, 'card-1', null, [CLASP]);
  assert.deepEqual(pick(trace, ['mode', 'targetMode', 'blockGain', 'cost', 'claspBlock', 'targets']),
    { mode: 'stance', targetMode: 'self', blockGain: 6, cost: 1, claspBlock: 0, targets: [] });
  assert.equal(previewTowerPlay(fight, 'card-1', target).reason, 'Illegal target');
  fight = playTowerCard(fight, 'card-1', null, [CLASP]);
  assert.equal(fight.combat.discardPile[0].id, 'card-1');
  assert.equal(fight.sidecar.firstAttackUsed, false);
  assert.equal(foe(fight).hp, 1000);
  assert.equal(foe(fight).statuses.weak, undefined);
  assert.deepEqual([player(fight).energy, player(fight).block], [2, 6]);
  fight = endTowerTurn(fight);
  assert.equal(previewTowerPlay(fight, 'card-1', target).reason, 'Not enough energy');
  assert.equal(previewTowerPlay(fight, 'card-2').mode, 'stance');
  fight = playTowerCard(playTowerCard(fight, 'card-2'), 'card-3');
  assert.deepEqual(fight.tower.stanceUsed, ['card-1', 'card-2', 'card-3']);
  const enough = start(deck, { player: { maxEnergy: 5, drawPerTurn: 10 } });
  const normal = previewTowerPlay(enough, 'card-1', target);
  assert.equal(normal.mode, 'normal');
  assert.equal(normal.targets[0].damagePerHit, 30);
  const empty = start(deck, { player: { maxEnergy: 0, drawPerTurn: 10 } });
  assert.equal(previewTowerPlay(empty, 'card-1', target).reason, 'Not enough energy');
  const blood = start(deck, { state: { hp: 15 }, modifiers: [hook({ onCombatStart: [status('blood-cost', 5)] })] });
  assert.equal(player(blood).statuses['blood-cost'], 1);
  const lethal = previewTowerPlay(blood, 'card-1', target);
  assert.equal(lethal.mode, 'normal');
  assert.equal(lethal.hpCostBreakdown.blockedByLethal, true);
});

test('Morning Rite starts after Poison, capped; Classic War Drum and First Hammer remain end-turn Ritual', () => {
  let fight = start(deckOf('watchmans-clapper', { cardId: 'war-drum', upgraded: true }), {
    state: { hp: 9, items: ['first-hammer'] }, enemies: [enemy({ intents: [intent(status('poison', 4, 'target')), intent()] })],
    modifiers: [hook({ onCombatStart: [status('morning-rite', 3)] })],
  });
  assert.equal(player(fight).statuses.strength, 3);
  fight = play(play(fight, 'watchmans-clapper'), 'war-drum');
  assert.deepEqual(player(fight).statuses, { ritual: 2, 'morning-rite': 3, strength: 3 });
  assert.equal(previewTowerEndTurn(fight).riteStrength, 3);
  fight = endTowerTurn(fight);
  assert.equal(player(fight).hp, 5);
  assert.equal(H(fight), 1);
  assert.equal(player(fight).statuses.strength, 8);
  const dying = structuredClone(fight);
  player(dying).hp = 3;
  const trace = previewTowerEndTurn(dying);
  assert.equal(trace.riteStrength, 0);
  assert.equal(trace.outcome, 'defeat');
  assert.equal(trace.nextTurnEnergy, null);
  const fatal = endTowerTurn(dying);
  assert.equal(player(fatal).statuses.strength, 10, 'only Classic end-turn Ritual fired');
  assert.equal(H(fatal), 2);
});

test('new summons start Morning Rite on their first real turn; Jam skips just the intent', () => {
  const summoned = enemy({ id: 'battered-guard', statuses: { 'morning-rite': 7 }, intents: [intent(attack(7)), intent(attack(1))] });
  let fight = start(deckOf(FREQUENCY_JAM.id), {
    enemies: [enemy({ intents: [intent({ type: 'summon', enemyId: summoned.id }), intent()] })], summons: [summoned],
  });
  fight = endTowerTurn(fight);
  const [minion] = fight.combat.enemies.slice(1);
  assert.equal(minion.statuses['morning-rite'], 3);
  assert.equal(minion.statuses.strength, undefined);
  assert.equal(player(fight).hp, 80);
  const jammed = play(fight, FREQUENCY_JAM.id, minion.id);
  assert.equal(getEnemyIntent(jammed.combat.enemies[1]).effects[0].amount, 7);
  fight = endTowerTurn(jammed);
  assert.equal(player(fight).hp, 80);
  assert.equal(fight.combat.enemies[1].statuses.strength, 3);
  assert.equal(fight.combat.enemies[1].statuses['morning-rite'], 3);
  assert.equal(fight.combat.enemies[1].intentIndex, 1);
  fight = endTowerTurn(fight);
  assert.equal(player(fight).hp, 73);
  const poisoned = start([], { enemies: [enemy({ maxHp: 4, statuses: { poison: 4, 'morning-rite': 2 }, intents: [intent(attack(99))] })] });
  const victory = endTowerTurn(poisoned);
  assert.equal(victory.combat.phase, 'victory');
  assert.equal(foe(victory).statuses.strength, undefined);
});

test('H detects each piercing hit; Cork Bracer saves the follow-up, only once', () => {
  const setup = (block, items = []) => start(deckOf('defend'), { state: { items }, enemies: [enemy({ intents: [intent(attack(4, 2))] })],
    modifiers: [hook({ onCombatStart: [{ type: 'block', amount: block }] })] });
  assert.equal(H(endTowerTurn(setup(8))), 0);
  const piercedTwice = endTowerTurn(setup(2));
  assert.equal(H(piercedTwice), 2);
  assert.equal(player(piercedTwice).hp, 74);
  const guarded = setup(2, ['cork-bracer']);
  const trace = previewTowerEndTurn(guarded);
  assert.equal(trace.hpLossCountAfter, 1);
  const log = [];
  const next = endTowerTurn(guarded, entry => log.push(entry));
  assert.deepEqual(log, [{ operation: 'block', source: { kind: 'relic', id: 'cork-bracer' }, before: 0, after: 4 }]);
  assert.equal(H(next), 1);
  assert.equal(player(next).hp, 78);
  assert.equal(H(endTowerTurn(next)), 3);
  const lethal = setup(0, ['cork-bracer']);
  player(lethal).hp = 4;
  const defeated = endTowerTurn(lethal);
  assert.equal(defeated.combat.phase, 'defeat');
  assert.equal(H(defeated), 1);
  assert.equal(player(defeated).block, 4, 'Bracer resolves after damage and cannot prevent the fatal hit');
});

test('pre-play H scales before Blood, Self-HP and Pain; healing cannot erase events', () => {
  const scaled = skill('scaled-cost', [attack(6), { type: 'heal', amount: 10 }],
    { type: 'attack', targetMode: 'single-enemy', cost: 2, selfHpCost: 2, hpLossScale: 2 });
  const getFight = hp => start(deckOf(scaled.id, 'last-stand-spike', 'banner-rend'), {
    state: { hp }, cards: [scaled], enemies: [enemy({ statuses: { thorns: 1 } })],
    modifiers: [hook({ onCombatStart: [inject('pain'), status('blood-cost', 1), status('poison', 1)] })],
  });
  let fight = deepFreeze(getFight(70));
  assert.equal(H(fight), 1);
  assert.equal(player(fight).hp, 69);
  const trace = preview(fight, scaled.id, target);
  assert.deepEqual(trace.hpCostBreakdown, { bloodHp: 6, selfHp: 2, painHp: 1, hpBefore: 69, hpAfter: 60, blockedByLethal: false });
  assert.equal(trace.targets[0].damagePerHit, 8);
  assert.equal(trace.hpLossCountAfter, 5);
  assert.equal(trace.player.hpAfter, 69, 'loss and heal net to zero but H survives');
  const logs = [];
  fight = play(fight, scaled.id, target, [], entry => logs.push(entry));
  assert.deepEqual(logs.map(entry => [entry.cause, entry.before, entry.after]), [
    ['blood-cost', 69, 63], ['self-hp-cost', 63, 61], ['pain', 61, 60],
  ]);
  assert.equal(H(fight), 5);
  assert.equal(player(fight).hp, 69);
  assert.equal(preview(fight, 'last-stand-spike', target).targets[0].damagePerHit, 14);
  assert.equal(preview(fight, 'banner-rend', target).hpCostBreakdown.selfHp, 1);
  assert.equal(H(play(fight, 'banner-rend', target)), 8);

  const blocked = deepFreeze(getFight(10));
  assert.equal(preview(blocked, scaled.id, 'enemy-99').reason, 'Illegal target');
  assert.deepEqual(preview(blocked, scaled.id, target).hpCostBreakdown,
    { bloodHp: 6, selfHp: 2, painHp: 1, hpBefore: 9, hpAfter: 9, blockedByLethal: true });
  const forbiddenLog = [];
  assert.throws(() => play(blocked, scaled.id, target, [], entry => forbiddenLog.push(entry)), /HP cost would be lethal/);
  assert.deepEqual(forbiddenLog, []);
  assert.deepEqual([player(blocked).hp, H(blocked), player(blocked).statuses['blood-cost']], [9, 1, 1]);
});

test('pre-play Pain does not trigger for a curse generated during the card; simultaneous Thorns KO is defeat', () => {
  const makePain = skill('make-pain', [inject('pain')]);
  let fight = start(deckOf(makePain.id, 'defend'), { cards: [makePain] });
  fight = play(fight, makePain.id);
  assert.equal(H(fight), 0);
  assert.equal(H(play(fight, 'defend')), 1);
  const doubleKO = start(deckOf('strike'), { state: { hp: 4 }, enemies: [enemy({ maxHp: 6, statuses: { thorns: 4 } })] });
  const trace = preview(doubleKO, 'strike', target);
  assert.equal(trace.player.lethal, true);
  assert.equal(trace.targets[0].lethal, true);
  const result = play(doubleKO, 'strike', target);
  assert.equal(result.combat.phase, 'defeat');
  assert.equal(player(result).hp, 0);
  assert.equal(foe(result).hp, 0);
  assert.equal(H(result), 1);
});

test('Doubt forecasts next-turn Weak after decay, and Weak actually affects next-turn damage', () => {
  const fight = deepFreeze(start(deckOf('strike'), { modifiers: [hook({ onCombatStart: [inject('doubt'), status('weak', 1)] })] }));
  const trace = previewTowerEndTurn(fight);
  assert.deepEqual(pick(trace, ['nextTurnWeak', 'doubtWeak', 'nextTurnEnergy']), { nextTurnWeak: 1, doubtWeak: 1, nextTurnEnergy: 3 });
  const next = endTowerTurn(fight);
  assert.equal(player(next).statuses.weak, 1);
  assert.equal(preview(next, 'strike', target).targets[0].damagePerHit, 4);
});

test('Stillness blocks only the first curse injection; active curse copies are unique across piles', () => {
  const curses = [inject('overheat', 'hand', 3), inject('pain', 'drawPile', 2), inject('doubt', 'discardPile', 3)];
  const options = { modifiers: [hook({ onCombatStart: [inject('dazed', 'discardPile'), ...curses] })],
    enemies: [enemy({ intents: [intent(...curses)] })], player: { drawPerTurn: 1 } };
  const guarded = start(deckOf('defend'), { ...options, curseImmunity: 1 });
  assert.equal(guarded.tower.curseImmunity, 0);
  assert.deepEqual(['dazed', 'overheat', 'pain', 'doubt'].map(id => curseCount(guarded, id)), [1, 0, 1, 1]);
  assert.equal(previewTowerEndTurn(guarded).nextTurnEnergy, 3);
  const repeated = endTowerTurn(guarded);
  assert.deepEqual(['overheat', 'pain', 'doubt'].map(id => curseCount(repeated, id)), [1, 1, 1]);
  const unguarded = start(deckOf('defend'), options);
  assert.deepEqual(['overheat', 'pain', 'doubt'].map(id => curseCount(unguarded, id)), [1, 1, 1]);
  assert.throws(() => start(deckOf('overheat')), /master deck definition/);
});

test('replaying Tower inputs from the same seed reproduces combat and Tower state exactly', () => {
  const deck = deepFreeze(deckOf('proofing-hammer', { cardId: 'thousand-forge-chisel', forgeRank: 1 }, 'banner-rend'));
  const options = deepFreeze({ startRng: createRng('tower-replay'), state: { items: ['thin-anvil-plate'] },
    enemies: [enemy({ randomStart: true, intents: [intent(attack(4, 2)), intent(inject('overheat', 'drawPile'))] })] });
  const actions = [['card-1'], ['card-2', target], null, ['card-3', target], null, ['card-2', target]];
  const replay = () => actions.reduce((fight, action) => action ? playTowerCard(deepFreeze(fight), ...action) : endTowerTurn(deepFreeze(fight)),
    start(deck, options));
  assert.deepEqual(replay(), replay());
});
