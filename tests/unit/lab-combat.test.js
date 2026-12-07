import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { endLabTurn, inspectLabPlay, playLabCard, previewLabEndTurn, previewLabPlay, resolveLabCardDef, startLabCombat } from '../../src/engine/lab-combat.js';
import { endTowerTurn, playTowerCard, previewTowerEndTurn, previewTowerPlay, startTowerCombat } from '../../src/engine/tower-combat.js';
import { createRng } from '../../src/engine/rng.js';
import { deepFreeze } from '../../src/engine/types.js';
import { LAB_BATCH1 } from '../../src/worlds/lab-batch1.js';
import { createLabCatalog, LAB_CATALOG, LAB_MECHANIC_IDS, validateLabCatalog } from '../../src/worlds/lab-catalog.js';

const enemy = (hp = 80, effects = [], statuses = {}, id = 'slag-runner') => ({ id, name: id, maxHp: hp, statuses,
  intents: [{ type: effects.length ? 'mixed' : 'wait', name: 'Action', effects }] });
const attack = amount => ({ type: 'attack', amount });
const inject = cardId => ({ type: 'add-card', cardId, pile: 'hand' });
const skill = (id, effects, flags = {}) => ({ id, name: id, type: 'skill', rarity: 'common', targetMode: 'self', cost: 0, effects, flags });
const one = 'enemy-1';
const node = { r: 1, world: 'kiln' };
function start(ids = [], { upgraded = false, energy = 3, foes = [enemy()], summons, hp = 80, stress = false,
  pack = LAB_MECHANIC_IDS, r = 1, fightIndex = 0, extra = [], draw = ids.length, handSize = 10, record } = {}) {
  const deck = ids.map((cardId, i) => ({ id: `card-${i + 1}`, cardId, upgraded }));
  const state = { deck, heroId: 'warrior', hp, maxHP: 80, lab: { mechanicIds: pack, openingSamples: true, curseStress: stress } };
  return startLabCombat(state, { ...node, r }, { enemies: foes, summons }, { startRng: createRng(31),
    player: { maxEnergy: energy, drawPerTurn: draw, maxHandSize: handSize }, cards: extra, sampleIds: deck.map(card => card.id), fightIndex }, record);
}
const lookup = (s, cardId) => s.combat.hand.find(card => card.cardId === cardId)?.id;
const peek = (s, cardId, target = null) => previewLabPlay(s, lookup(s, cardId), target);
const play = (s, cardId, target = null, record) => playLabCard(s, lookup(s, cardId), target, [], record);
const damage = (s, cardId) => peek(s, cardId, one).targets[0].totalDamage;

// The existing Tower suite additionally compares every snapshot and record to
// the historical unextended Era kernel across both heroes and seeded battles.
test('omitting the Tower adapter and using an empty one are byte-identical at each step', () => {
  const deck = Array.from({ length: 8 }, (_, i) => ({ id: `card-${i + 1}`, cardId: i < 5 ? 'strike' : 'defend', upgraded: false }));
  const state = { heroId: 'warrior', deck, hp: 80, maxHP: 80, items: ['return-spring'] };
  const logs = [[], []], records = logs.map(log => entry => log.push(entry));
  const adapters = [undefined, {}], transcript = [];
  let fights = adapters.map((adapter, i) => startTowerCombat(state, node, { enemies: [enemy(54, [attack(10)])] },
    { startRng: createRng(42) }, records[i], adapter));
  for (let i = 0; i < 40; i++) {
    transcript.push(fights[0]);
    assert.equal(JSON.stringify(fights[0]), JSON.stringify(fights[1]));
    assert.deepEqual(logs[0], logs[1]);
    const { combat } = fights[0];
    if (combat.phase !== 'player') break;
    const id = lookup(fights[0], 'strike');
    const playing = id && combat.player.energy > 0;
    const forecasts = fights.map((fight, j) => playing ? previewTowerPlay(fight, id, one, state.items, adapters[j]) :
      previewTowerEndTurn(fight, adapters[j]));
    transcript.push(forecasts[0]);
    assert.deepEqual(...forecasts);
    fights = fights.map((fight, j) => playing ? playTowerCard(fight, id, one, state.items, records[j], adapters[j]) :
      endTowerTurn(fight, records[j], adapters[j]));
  }
  assert.equal(fights[0].combat.phase, 'victory');
  // Snapshots, forecasts and records captured from main@3eeca6a before hooks.
  assert.equal(createHash('sha256').update(JSON.stringify([transcript, logs[0]])).digest('hex'),
    '6919adb24c7935cec523c50668bcd68733e30ef39c7fc18269d4ccdea987a389');
});

test('registry freezes both faces and rejects invalid registration, copy, SVG, and semantics', () => {
  assert.deepEqual(LAB_CATALOG.mechanicIds, ['cadence', 'verdict', 'margins']);
  assert.equal(Object.keys(LAB_CATALOG.byCard).length, 18);
  assert.ok(Object.isFrozen(LAB_CATALOG.byCard['lv-stay'].upgrade.effects[1]));
  assert.equal(validateLabCatalog(LAB_BATCH1), true);
  const broken = [
    p => { p[1].id = p[0].id; }, p => { p[2].stressCard.id = p[0].stressCard.id; },
    ...['strike', 'brass-brace', 'dazed', 'greed-debt', 'frequency-jam'].map(id => p => { p[0].orderedCards[0].id = id; p[0].samplePriority[0] = id; }),
    p => { p[0].samplePriority = []; }, p => { p[0].samplePriority[1] = 'lv-writ'; },
    p => { p[0].samplePriority[1] = p[0].samplePriority[0]; }, p => { delete p[0].samplePriority; },
    p => { delete p[0].orderedCards[0].rules['zh-CN']; }, p => { delete p[0].orderedCards[0].upgrade.micro.en; },
    p => { delete p[0].orderedCards[0].names.en; }, p => { delete p[0].orderedCards[0].upgrade; },
    p => { p[0].orderedCards[0].icon = 'fake'; }, p => { p[0].orderedCards[0].trigger = 'missing'; },
    p => { delete p[0].handlers.finale.preview; }, p => { p[0].handlers.finale.preview = 'stub'; },
  ];
  for (const mutate of broken) { const packs = structuredClone(LAB_BATCH1); mutate(packs); assert.throws(() => createLabCatalog(packs), TypeError); }
});

for (const upgraded of [false, true]) {
  const face = (base, plus) => upgraded ? plus : base;
  const label = upgraded ? 'upgraded' : 'base';
  const deal = (ids, options) => start(ids, { upgraded, ...options });
  test(`${label}: Cadence locks cost and damage, pays Finale only with energy, and counts plays not hits`, () => {
    const beat = 'lc-last-beat', dial = 'lc-step-dial', guard = 'lc-fold-guard', pickup = 'lc-pickup', fly = 'lc-flywheel';
    let s = deal([beat], { energy: 1 });
    assert.equal(peek(s, beat).blockGain, face(9, 11));
    assert.equal(peek(s, beat).signature, 'finale');
    s.combat.player.statuses = { dexterity: 3, frail: 1 };
    assert.equal(peek(s, beat).blockGain, Math.floor((face(9, 11) + 3) * 0.75));
    s.combat.player.statuses = { 'blood-cost': 1 };
    assert.deepEqual([peek(s, beat).blockGain, peek(s, beat).hpCostBreakdown.bloodHp, peek(s, beat).energySpent], [face(5, 7), 3, 0]);
    assert.equal(play(s, beat).combat.player.energy, 1);
    s = deal([beat, pickup], { energy: 0 });
    assert.equal(peek(s, beat).playable, false);
    assert.equal(peek(s, pickup, one).signature, undefined);
    assert.equal(damage(s, pickup), face(3, 5));
    for (const energy of [1, 2, 3]) {
      s = deal([dial, guard], { energy });
      assert.equal(damage(s, dial), energy === 1 ? face(6, 8) : face(13, 16));
      assert.equal(peek(s, dial, one).energySpent, Math.min(2, energy));
      assert.equal(peek(s, guard).blockGain, energy === 1 ? face(5, 7) : face(12, 15));
      assert.equal(peek(s, guard).energySpent, Math.min(2, energy));
    }
    s.combat.player.statuses['blood-cost'] = 1;
    assert.equal(peek(s, dial, one).hpCostBreakdown.bloodHp, 6);
    assert.equal(peek(s, guard).hpCostBreakdown.bloodHp, 6);
    const free = skill('free', []);
    s = deal([fly, free.id, pickup], { extra: [free], energy: 3 });
    assert.equal(peek(s, fly, one).hits, 3);
    assert.equal(s.lab.playsThisTurn, 0); // Cancelling the preview was not a play.
    s = play(s, fly, one);
    assert.equal(s.lab.playsThisTurn, 1);
    assert.equal(damage(s, pickup), face(3, 5));
    s = play(s, free.id);
    s.combat.player.statuses = { strength: 3, weak: 1 };
    s.combat.enemies[0].statuses.vulnerable = 1;
    assert.equal(damage(s, pickup), Math.floor((face(7, 9) + 3) * 0.75 * 1.5));
    assert.ok(play(s, pickup, one).combat.exhaustPile.some(card => card.cardId === pickup));
    for (const energy of [1, 3, 5]) {
      s = deal([fly], { energy, foes: [enemy(80, [], { thorns: 2 })] });
      s.combat.player.statuses['blood-cost'] = 1;
      const preview = peek(s, fly, one);
      const hits = Math.min(energy, 3);
      assert.deepEqual([preview.energySpent, preview.hits, preview.targets[0].totalDamage, preview.recoil.hpLoss], [energy, hits, hits * face(5, 6), hits * 2]);
      const after = play(s, fly, one);
      assert.equal(after.combat.player.energy, 0);
      assert.equal(after.combat.player.statuses['blood-cost'], 1);
    }
    assert.equal(inspectLabPlay(deal([fly], { energy: 0 }), 'card-1', one).reason, 'Not enough energy');
    s = deal([fly], { energy: 5, hp: 2, foes: [enemy(30, [], { thorns: 2 })] });
    assert.equal(peek(s, fly, one).targets[0].hits, 1);
    assert.equal(play(s, fly, one).combat.phase, 'defeat');
    s = deal([fly], { energy: 5, foes: [enemy(face(5, 6))] });
    assert.equal(peek(s, fly, one).targets[0].hits, 1);
  });

  test(`${label}: Verdict applies capped Doom, exact rewards and unscaled wraparound spill`, () => {
    const writ = 'lv-writ', stay = 'lv-stay', caliper = 'lv-caliper', offcut = 'lv-offcut', black = 'lv-black-dial';
    let s = deal([writ, stay], { foes: [enemy(11)] });
    assert.deepEqual([peek(s, stay, one).blockGain, peek(s, stay, one).targets[0].statusesApplied.doom], [face(5, 7), face(3, 4)]);
    s = play(s, stay, one);
    const mark = peek(s, writ, one).targets[0];
    assert.equal(mark.doomExecuteAfterAction, true);
    assert.equal(mark.lethal, false);
    assert.equal(mark.statusesApplied.doom, face(8, 11));
    s = deal([writ], { foes: [enemy(80, [], { doom: 29 })] });
    s = endLabTurn(play(s, writ, one));
    assert.equal(s.combat.enemies[0].statuses.doom, 30);
    s = deal([caliper], { foes: [enemy(face(5, 7), [], { thorns: 1 })] });
    s.combat.enemies[0].block = 2;
    assert.equal(peek(s, caliper, one).blockGain, face(6, 8));
    assert.ok(peek(s, caliper, one).exactKill);
    assert.equal(play(s, caliper, one).combat.player.hp, 79);
    s.combat.player.hp = 1;
    assert.equal(play(s, caliper, one).combat.phase, 'defeat');
    assert.equal(peek(s, caliper, one).blockGain, 0);
    s = deal([offcut], { foes: [enemy(2, [], { vulnerable: 3, thorns: 40 }), enemy(40), enemy(2)] });
    s.combat.player.statuses.strength = 10;
    s.combat.enemies[0].block = 1;
    const spill = peek(s, offcut, 'enemy-3');
    assert.deepEqual(spill.spill, { from: 'enemy-3', to: one, amount: face(6, 8) });
    assert.deepEqual(spill.targets.map(x => [x.id, x.hpLoss, !!x.secondary]), [['enemy-3', 2, false], [one, 2, true]]);
    assert.equal(spill.player.hpLoss, 0);
    assert.equal(play(s, offcut, 'enemy-3').combat.enemies[1].hp, 40); // No re-spill.
    s = deal([offcut], { foes: [enemy(face(5, 8)), enemy(20)] });
    s.combat.enemies[0].block = 2;
    assert.equal(peek(s, offcut, one).spill.amount, 1);
    s = deal([black], { foes: [enemy(face(5, 7)), enemy(14), enemy(40)] });
    const after = play(s, black, one);
    assert.deepEqual(after.combat.enemies.map(foe => [foe.hp, foe.statuses.doom ?? 0]), [[0, 0], [face(9, 7), face(8, 10)], [face(35, 33), face(8, 10)]]);
  });

  test(`${label}: Margins respects full-hand edges, public held reactions and per-instance Needle charges`, () => {
    const edge = 'lm-edge', twin = 'lm-twin-margin', fold = 'lm-soft-fold', ink = 'lm-ink', spool = 'lm-spool';
    let s = deal(['strike', 'defend', 'strike', 'defend', 'strike', edge, twin, 'defend']);
    s.combat.hand.push(s.combat.hand.shift());
    s.combat.hand.push(s.combat.hand.shift());
    assert.equal(damage(s, edge), face(5, 7));
    assert.equal(damage(s, twin), face(9, 12));
    s.combat.hand.reverse();
    assert.equal(damage(s, edge), face(5, 7));
    s = deal([edge]);
    assert.equal(damage(s, edge), face(10, 13));
    assert.equal(damage(deal([twin]), twin), face(14, 18));
    const skillDraw = { ...skill('pay-draw', [{ type: 'draw', amount: 2 }]), cost: 2 };
    s = deal([skillDraw.id, fold, ink, fold, ink], { extra: [skillDraw], draw: 3, energy: 5 });
    assert.equal(peek(s, fold).blockGain, face(4, 6));
    const affected = peek(s, skillDraw.id);
    assert.deepEqual(affected.handReactions, [{ instanceId: 'card-2', kind: 'morph', baseBlock: face(11, 14), block: face(11, 14) },
      { instanceId: 'card-3', kind: 'discount', cost: 1 }]);
    assert.deepEqual(s.lab.held, {});
    s = play(s, skillDraw.id);
    assert.deepEqual(s.lab.held, { 'card-2': true, 'card-3': true });
    s.combat.player.statuses = { dexterity: 3, frail: 1, strength: 2, weak: 1 };
    s.combat.enemies[0].statuses.vulnerable = 1;
    assert.equal(peek(s, fold).blockGain, Math.floor((face(11, 14) + 3) * 0.75));
    assert.equal(peek(s, ink, one).energySpent, 1);
    assert.equal(damage(s, ink), Math.floor((face(10, 13) + 2) * 0.75 * 1.5));
    s = play(s, fold);
    assert.equal(s.lab.held['card-2'], undefined);
    assert.equal(peek(s, ink, one).energySpent, 1);
    s = endLabTurn(s);
    assert.deepEqual(s.lab.held, {});
    s = deal([spool, 'strike']);
    const initial = peek(s, spool, one);
    assert.equal(initial.targets[0].totalDamage, face(5, 7));
    assert.deepEqual([initial.destination, initial.needleUsesRemaining, initial.hiddenDraw], ['hand', 1, 0]);
    s = play(s, spool, one);
    assert.equal(s.combat.hand.at(-1).cardId, spool);
    assert.equal(resolveLabCardDef(s, s.combat.hand.at(-1)).usesRemaining, 1);
    assert.equal(peek(s, spool, one).exhausts, true);
    s = play(s, spool, one);
    assert.equal(s.combat.exhaustPile[0].cardId, spool);
    assert.equal(s.lab.uses['card-1'], 2);
  });
}

test('Doom checks only after poison, the actor’s intent and passives; Jam and summons obey actor boundaries', () => {
  let s = start([], { foes: [enemy(10, [attack(6), { type: 'block', amount: 15 }], { doom: 8, poison: 2, metallicize: 3 })] });
  const forecast = previewLabEndTurn(s);
  assert.deepEqual([forecast.outcome, forecast.hpAfter, forecast.doomExecutions], ['victory', 74, [{ targetId: one, hpLoss: 8, doom: 8 }]]);
  const after = endLabTurn(s);
  assert.equal(after.combat.enemies[0].block, 18);
  assert.equal(after.combat.enemies[0].hp, 0);
  s.sidecar.stunTarget = one;
  assert.equal(previewLabEndTurn(s).hpAfter, 80);
  assert.equal(endLabTurn(s).combat.phase, 'victory');
  s.sidecar.stunTarget = null;
  s.combat.player.hp = 5;
  assert.deepEqual(previewLabEndTurn(s).doomExecutions, []);
  assert.equal(endLabTurn(s).combat.phase, 'defeat');
  s = start([], { foes: [enemy(10, [{ type: 'summon', enemyId: 'new-foe' }], { doom: 30 })],
    summons: [enemy(2, [attack(2)], { doom: 3 }, 'new-foe')] });
  s = endLabTurn(s);
  assert.deepEqual(s.combat.enemies.map(foe => foe.hp), [0, 2]);
  assert.equal(s.combat.player.hp, 80);
  const second = previewLabEndTurn(s);
  assert.deepEqual([second.hpAfter, second.doomExecutions[0].targetId, second.outcome], [78, 'enemy-2', 'victory']);
});

test('Needle charge remains consumed if an on-play draw fills its slot', () => {
  const s = start(['lm-spool', 'strike'], { draw: 1, handSize: 1 });
  s.combat.cards.find(card => card.id === 'lm-spool').effects.push({ type: 'draw', amount: 1 });
  const after = play(s, 'lm-spool', one);
  assert.equal(peek(s, 'lm-spool', one).destination, 'discardPile');
  assert.equal(after.combat.discardPile[0].cardId, 'lm-spool');
  assert.equal(after.lab.uses['card-1'], 1);
  assert.equal(after.combat.hand[0].cardId, 'strike');
});

test('stress curses are ethereal and unplayable, bypass Block, and report actual loss and avoidance', () => {
  for (const [index, curse] of ['lc-missed-beat', 'lv-unsigned', 'lm-crease'].entries()) {
    const pack = [LAB_MECHANIC_IDS[index]];
    const options = { pack, stress: true, draw: 2 };
    const s = start([['strike', 'lv-writ', 'lm-edge'][index]], options);
    assert.equal(s.combat.hand.at(-1).cardId, curse);
    assert.equal(peek(s, curse).playable, false);
    s.combat.player.block = 100;
    const forecast = previewLabEndTurn(s);
    const after = endLabTurn(s);
    assert.equal(forecast.curseHpLoss, 2);
    assert.equal(after.combat.player.hp, 78);
    assert.ok(after.combat.exhaustPile.some(card => card.cardId === curse));
    if (index === 0) s.combat.player.energy = 1;
    const avoided = play(s, s.combat.hand[0].cardId, one);
    assert.equal(previewLabEndTurn(avoided).stressCurses[0].avoided, true);
    s.combat.player.hp = 1;
    assert.deepEqual([previewLabEndTurn(s).curseHpLoss, previewLabEndTurn(s).outcome], [1, 'defeat']);
    assert.equal(endLabTurn(s).combat.player.block, 100);
  }
  const capped = start(['lv-writ'], { pack: ['verdict'], stress: true, draw: 2, foes: [enemy(80, [], { doom: 30 })] });
  const after = play(capped, 'lv-writ', one);
  assert.equal(after.lab.doomIncreasedThisTurn, false);
  assert.equal(previewLabEndTurn(after).curseHpLoss, 2);
  const killed = start(['lv-caliper'], { pack: ['verdict'], stress: true, draw: 2, foes: [enemy(7), enemy(40)] });
  assert.equal(previewLabEndTurn(play(killed, 'lv-caliper', one)).curseHpLoss, 0);
});

test('setup strips only negative enemy injections; stress rotates and is scheduled once by the actual opener', () => {
  const marker = skill('harmless', []);
  const strikeDeck = ['strike', 'strike', 'strike', 'defend', 'defend', 'defend'];
  for (let fightIndex = 1; fightIndex <= 3; fightIndex++) {
    let s = start(strikeDeck, { fightIndex, r: 5, stress: true, draw: 3, extra: [marker],
      foes: [enemy(30, [inject('dazed')]), enemy(30, [inject('cinder-burn'), inject(marker.id), attack(3)])] });
    const expected = ['lc-missed-beat', 'lv-unsigned', 'lm-crease'][fightIndex % 3];
    assert.deepEqual(s.combat.enemies[0].definition.intents[0], { name: 'Wait', type: 'wait', effects: [] });
    assert.deepEqual(s.combat.enemies[1].definition.intents[0].effects, [inject(marker.id), attack(3)]);
    assert.equal(s.combat.hand.some(card => card.cardId === expected), false);
    s.sidecar.stunTarget = one;
    assert.equal(previewLabEndTurn(s).stressInjection, null);
    s = endLabTurn(s);
    assert.equal(s.lab.openingEnemyActed, false);
    const forecast = previewLabEndTurn(s);
    assert.equal(forecast.stressInjection.cardId, expected);
    assert.equal(forecast.hiddenDraw, 2);
    s = endLabTurn(s);
    assert.equal(s.combat.hand.at(-1).cardId, expected);
    assert.equal(previewLabEndTurn(s).stressInjection, null);
  }
  const killed = start(['strike', 'strike'], { stress: true, draw: 3, foes: [enemy(6), enemy(90)] });
  assert.equal(previewLabEndTurn(play(killed, 'strike', one)).stressInjection, null);
  const summon = { type: 'summon', enemyId: 'new-foe' };
  const withSummon = start(['strike', 'strike'], { stress: true, r: 2, foes: [enemy(6), enemy(90, [summon])],
    summons: [enemy(10, [], {}, 'new-foe')] });
  assert.equal(previewLabEndTurn(endLabTurn(play(withSummon, 'strike', one))).stressInjection, null);
});

test('already-held stress curse or full hand skips injection without reducing normal draw', () => {
  const curse = 'lc-missed-beat';
  const retain = skill('retained', [], { retain: true });
  const duplicate = start(['strike', 'strike', 'strike', 'strike'], { stress: true, draw: 3 });
  duplicate.combat.cards.find(card => card.id === curse).flags = { retain: true };
  const preview = previewLabEndTurn(duplicate);
  assert.equal(preview.stressInjection, null);
  assert.equal(preview.hiddenDraw, 3);
  const full = start([retain.id, retain.id, retain.id], { r: 2, stress: true, draw: 2, handSize: 2, extra: [retain] });
  const after = endLabTurn(full);
  assert.equal(after.combat.hand.length, 2);
  assert.equal(after.combat.drawPile.length, 0); // Attempted normal draw overflowed, not reserved for a curse.
  assert.equal(after.combat.discardPile.length, 1);
  assert.equal(previewLabEndTurn(full).stressInjection, null);
});

test('frozen forecasts memoize synchronously, never observe concealed draw order, and keep public deltas', () => {
  const draw = skill('draw', [{ type: 'draw', amount: 2 }]);
  const x = start([draw.id, 'lm-ink', 'lm-soft-fold', 'strike', 'defend', 'lm-spool'], { extra: [draw], draw: 3 });
  const y = structuredClone(x);
  y.combat.drawPile.reverse();
  deepFreeze(x); deepFreeze(y);
  const a = peek(x, draw.id);
  assert.strictEqual(peek(x, draw.id), a);
  assert.equal(a.hiddenDraw, 2);
  assert.deepEqual(a.handReactions, [{ instanceId: 'card-2', kind: 'discount', cost: 1 }]);
  assert.equal(JSON.stringify(a), JSON.stringify(peek(y, draw.id)));
  const end = previewLabEndTurn(x);
  assert.strictEqual(previewLabEndTurn(x), end);
  assert.equal(end.hiddenDraw, 3);
  assert.equal(JSON.stringify(end), JSON.stringify(previewLabEndTurn(y)));
});
