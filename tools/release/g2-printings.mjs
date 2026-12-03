import assert from 'node:assert/strict';
import { endTurn, playCard, startCombat } from '../../src/engine/combat.js';
import { previewCardPlay } from '../../src/engine/effects.js';
import { createRng } from '../../src/engine/rng.js';
import { createRun, dispatchWithOutcome, getActiveModifiers, getRunCardDefinitions } from '../../src/engine/run.js';
import { describeConnectionPreview } from '../../src/ui/viewmodel.js';
import { enemy, quickRouteToBoss, winQuickFight } from '../../tests/helpers.js';
import { altarAt } from '../../tests/fixtures/outcome.js';

const player = { hp: 60, maxHp: 75, maxEnergy: 6, drawPerTurn: 1, maxHandSize: 10 };
const registry = createRun().registry;
const defs = hero => getRunCardDefinitions(registry, hero);
const printing = (def, upgraded) => upgraded ? { ...def, ...def.upgrade, flags: { ...def.flags, ...def.upgrade.flags } } : def;
const instance = (cardId, i = 1, upgraded = false) => ({ id: `card-${i}`, cardId, upgraded });
const dummy = overrides => enemy({ maxHp: 200, ...overrides });
const build = ({ cards = defs('warrior'), hand = [], drawPile = [], discardPile = [], enemies = [dummy(), dummy()], overrides = {}, modifiers = [], summons } = {}) => {
  const combat = startCombat({ player: { ...player, ...overrides }, deck: [], cards, encounter: { enemies, summons },
    rng: createRng('printing-sweep').serialize(), modifiers });
  return Object.assign(combat, { hand, drawPile, discardPile });
};
const actor = ({ hp, block, statuses }) => ({ hp, block, statuses });

// Independent expectation for the current catalog in a nonlethal, non-reshuffle
// lane. Unsupported new card mechanics fail closed rather than bypassing the
// sweep. Complicated timing/terminal interactions have explicit vectors below.
function expected(combat, card, hit) {
  const p = actor(structuredClone(combat.player));
  const foes = combat.enemies.map(e => actor(structuredClone(e)));
  const given = combat.enemies.findIndex(e => e.id === hit);
  let energy = combat.player.energy - card.cost, drawn = 0, grossBlock = 0;
  const affected = (effect, fallback) => {
    switch (effect.target ?? fallback) {
      case 'self': return [p];
      case 'all-enemies': return foes;
      case 'target': return card.targetMode === 'self' ? [p] : card.targetMode === 'all-enemies' ? foes : [foes[given]];
      default: assert.fail(`Unmodeled target: ${effect.target}`);
    }
  };
  for (const e of card.effects) {
    switch (e.type) {
      case 'attack':
        for (const t of affected(e, 'target')) {
          const weak = p.statuses.weak ? 3 / 4 : 1;
          const vuln = t.statuses.vulnerable ? 3 / 2 : 1;
          const total = (e.hits ?? 1) * Math.floor((e.amount + (p.statuses.strength ?? 0)) * weak * vuln);
          t.hp -= Math.max(0, total - t.block);
          t.block = Math.max(0, t.block - total);
          assert.ok(t.hp > 0, 'nonlethal printing lane exhausted');
        }
        break;
      case 'block': {
        const amount = Math.floor((e.amount + (p.statuses.dexterity ?? 0)) * (p.statuses.frail ? 3 / 4 : 1));
        grossBlock += amount;
        p.block += amount;
        break;
      }
      case 'status':
        for (const t of affected(e, 'self')) t.statuses[e.status] = (t.statuses[e.status] ?? 0) + e.amount;
        break;
      case 'draw': drawn += e.amount; break;
      case 'energy': energy += e.amount; break;
      case 'heal': p.hp = Math.min(combat.player.maxHp, p.hp + e.amount); break;
      default: assert.fail(`Unmodeled effect ${e.type} on ${card.id}`);
    }
  }
  return { p, foes, energy, drawn, grossBlock };
}

function compare(combat, id, hit) {
  const before = JSON.stringify(combat);
  const preview = previewCardPlay(combat, id, hit);
  const ui = describeConnectionPreview({ phase: 'combat', combat }, id, hit);
  assert.equal(JSON.stringify(combat), before);
  const committed = playCard(combat, id, hit);
  assert.equal(JSON.stringify(combat), before);
  assert.equal(preview.playable, true);
  for (const [forecast, live] of [[preview.player, committed.player], ...preview.targets.map(t => [t, committed.enemies.find(e => e.id === t.id)])]) {
    assert.equal(forecast.hpAfter, live.hp);
    assert.equal(forecast.blockAfter, live.block);
  }
  assert.equal(preview.player.energyAfter, committed.player.energy);
  for (const [actorId, forecast] of Object.entries(ui.targetDeltas)) {
    const live = actorId === 'player' ? committed.player : committed.enemies.find(e => e.id === actorId);
    assert.equal(forecast.hpAfter, live.hp);
    assert.equal(forecast.blockAfter, live.block);
  }
  return { preview, committed };
}

export function auditPrintings() {
  const coverage = [], seen = new Set();
  for (const hero of ['warrior', 'rogue']) for (const def of defs(hero)) for (const upgraded of def.upgrade ? [false, true] : [false]) {
    const group = ['starter', 'class'].includes(def.pool) ? hero : `F${def.floor ?? 'shared'}`;
    const key = `${group}/${def.id}${upgraded ? '+' : ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const card = printing(def, upgraded), inHand = instance(def.id, 1, upgraded);
    try {
      const effects = [...new Set(card.effects.map(e => e.type))];
      for (const modified of [false, true]) {
        const drawPile = Array.from({ length: 10 }, (_, i) => instance('defend', i + 2));
        const combat = build({ cards: defs(hero), hand: [inHand], drawPile });
        if (modified) {
          Object.assign(combat.player.statuses, { strength: 2, dexterity: 2, weak: 1, frail: 1 });
          combat.enemies[1].statuses.vulnerable = 2;
        }
        combat.enemies[0].block = 3;
        combat.enemies[1].block = 9;
        const target = card.targetMode === 'single-enemy' ? 'enemy-2' : card.targetMode === 'self' ? 'player' : null;
        if (card.cost === null) {
          const before = JSON.stringify(combat);
          const rejected = previewCardPlay(combat, inHand.id, target);
          assert.equal(rejected.reason, 'Card is unplayable');
          assert.equal(rejected.playable, false);
          assert.deepEqual(rejected.targets, []);
          describeConnectionPreview({ phase: 'combat', combat }, inHand.id, target);
          assert.throws(() => playCard(combat, inHand.id, target), /unplayable/);
          assert.equal(JSON.stringify(combat), before);
          continue;
        }
        const { preview, committed } = compare(combat, inHand.id, target);
        const e = expected(combat, card, target);
        assert.deepEqual(actor(committed.player), e.p);
        assert.deepEqual(committed.enemies.map(actor), e.foes);
        assert.equal(committed.player.energy, e.energy);
        assert.equal(preview.blockGain, e.grossBlock);
        assert.equal(preview.heal, e.p.hp - combat.player.hp);
        assert.equal(preview.draw, e.drawn);
        assert.deepEqual(committed.hand, drawPile.slice(0, e.drawn));
        assert.deepEqual(committed.drawPile, drawPile.slice(e.drawn));
        const destination = card.type === 'power' ? 'powers' : card.flags?.exhaust ? 'exhaustPile' : 'discardPile';
        for (const pile of ['powers', 'exhaustPile', 'discardPile']) assert.deepEqual(committed[pile], pile === destination ? [inHand] : []);
        assert.deepEqual(committed.rng, combat.rng);
      }
      coverage.push({ key, cardId: def.id, group, upgraded, effects, playable: card.cost !== null });
    } catch (error) { throw new Error(`Printing ${key}: ${error.message}`, { cause: error }); }
  }
  for (const id of ['cinder-burn', 'dazed', 'slag-gunk', 'iron-shackle', 'greed-debt']) assert.ok(coverage.some(row => row.cardId === id));
  // Slag Gunk is deliberately playable (1 Energy, Exhaust), unlike the four
  // cost-null exceptions. Check the unpaid case explicitly as well.
  const gunk = build({ hand: [instance('slag-gunk')] });
  gunk.player.energy = 0;
  assert.equal(previewCardPlay(gunk, 'card-1', null).reason, 'Not enough energy');
  assert.throws(() => playCard(gunk, 'card-1', null), /Not enough energy/);
  return coverage;
}

export function auditCorners() {
  const cases = {};
  const test = (name, fn) => { try { cases[name] = fn(); } catch (error) { throw new Error(`${name}: ${error.message}`, { cause: error }); } };
  test('multi-hit Block and Thorns', () => {
    const combat = build({ hand: [instance('twin-cut')], enemies: [dummy({ statuses: { thorns: 3 } })] });
    combat.enemies[0].block = 6;
    combat.player.block = 4;
    const { preview, committed } = compare(combat, 'card-1', 'enemy-1');
    assert.deepEqual([preview.targets[0].hits, preview.targets[0].blocked, committed.enemies[0].hp, committed.player.hp], [2, 6, 198, 58]);
    assert.deepEqual(preview.recoil, { blocked: 4, hpLoss: 2 });
    return { hits: 2, blocked: 6, recoil: preview.recoil };
  });
  test('lethal interruption and double KO', () => {
    const combat = build({ hand: [instance('twin-cut')], enemies: [dummy({ maxHp: 4, statuses: { thorns: 3 } })], overrides: { hp: 3 } });
    const { preview, committed } = compare(combat, 'card-1', 'enemy-1');
    assert.equal(committed.phase, 'defeat');
    assert.equal(preview.targets[0].hits, 1);
    assert.equal(committed.enemies[0].hp, 0);
    assert.equal(committed.player.hp, 0);
    const run = { ...createRun(), phase: 'combat', combat };
    const { state, outcome } = dispatchWithOutcome(run, { type: 'PLAY_CARD', cardInstanceId: 'card-1', targetId: 'enemy-1' });
    assert.equal(state.phase, 'defeat');
    assert.deepEqual(outcome.facts.map(f => [f.operation, f.cause, f.before, f.after]), [['lose-hp', 'thorns', 3, 0]]);
    const losesFirst = build({ hand: [instance('breaching-blow')], enemies: [dummy({ statuses: { thorns: 3 } })], overrides: { hp: 3 } });
    const interrupted = compare(losesFirst, 'card-1', 'enemy-1').committed;
    assert.equal(interrupted.enemies[0].statuses.vulnerable, undefined, 'lethal Thorns cancels a later effect');
    return { resolvedHits: 1, terminal: state.phase };
  });
  test('reshuffle at full hand', () => {
    const hand = [instance('acrobatics'), ...Array.from({ length: 9 }, (_, i) => instance('defend', i + 2))];
    const discardPile = [instance('defend', 11)];
    const combat = build({ cards: defs('rogue'), hand, discardPile });
    const { preview, committed } = compare(combat, 'card-1', 'player');
    assert.equal(preview.draw, 1);
    assert.deepEqual(committed.hand, [...hand.slice(1), ...discardPile]);
    assert.deepEqual(committed.discardPile, [hand[0]]);
    assert.deepEqual(committed.drawPile, []);
    return { drawn: 1, hand: 10 };
  });
  test('retain, ethereal, Burn, Greed Debt and exhaust', () => {
    const hand = ['brass-buckler', 'dazed', 'cinder-burn', 'greed-debt', 'iron-shackle', 'slag-gunk'].map((id, i) => instance(id, i + 1));
    const combat = build({ hand, drawPile: [instance('defend', 7)] });
    combat.player.block = 12;
    const { committed } = compare(combat, 'card-6', null);
    const facts = [];
    const next = endTurn(committed, fact => facts.push(fact));
    assert.deepEqual(next.hand.map(i => i.cardId), ['brass-buckler', 'defend']);
    assert.deepEqual(next.exhaustPile.map(i => i.cardId), ['slag-gunk', 'dazed']);
    assert.deepEqual(next.discardPile.map(i => i.cardId), ['cinder-burn', 'greed-debt', 'iron-shackle']);
    assert.equal(next.player.hp, 57);
    assert.deepEqual(facts.map(f => [f.source.id, f.operation, f.before, f.after]), [
      ['cinder-burn', 'lose-hp', 60, 58], ['greed-debt', 'lose-hp', 58, 57],
    ]);
    assert.deepEqual(endTurn(committed), next);
    return { hpLoss: 3, exhaust: 2 };
  });
  test('summon cap, stable IDs and dead slots', () => {
    const helper = dummy({ id: 'minion' });
    const summon = dummy({ intents: [{ name: 'Summon', effects: [{ type: 'summon', enemyId: helper.id }] }] });
    const combat = build({ enemies: [summon, summon], summons: [helper] });
    const next = endTurn(combat);
    assert.deepEqual(next.enemies.map(e => [e.id, e.definition.id]), [['enemy-1', 'dummy'], ['enemy-2', 'dummy'], ['enemy-3', 'minion']]);
    next.enemies[2].hp = 0;
    assert.deepEqual(endTurn(next).enemies.filter(e => e.hp > 0).map(e => e.id), ['enemy-1', 'enemy-2', 'enemy-4']);
    return { liveCap: 3 };
  });
  test('ordered duplicate hooks', () => {
    const relic = registry.find(p => p.floor === 21).pools.relics.find(r => r.id === 'emberspoon');
    const combat = build({ modifiers: [relic, relic] });
    const facts = [];
    assert.equal(endTurn(combat, f => facts.push(f)).player.hp, 62);
    assert.deepEqual(facts.map(f => [f.source.copy, f.before, f.after]), [[1, 60, 61], [2, 61, 62]]);
    return { copies: 2 };
  });
  test('boss reward, recovery and floor expiry', () => {
    const boss = quickRouteToBoss(altarAt(21), 'warm-anvil');
    assert.equal(boss.path.at(-1).type, 'boss');
    const reward = winQuickFight(boss);
    reward.player.hp = 31;
    const { state, outcome } = dispatchWithOutcome(reward, { type: 'SKIP_REWARD' });
    const recovery = Math.floor((reward.player.maxHp - 31) / 2);
    assert.equal(state.player.hp, 31 + recovery);
    assert.equal(state.floor, 22);
    assert.equal(state.phase, 'blessing');
    assert.deepEqual(state.clearedFloors, [21]);
    assert.ok(!getActiveModifiers(state).some(modifier => modifier.id === 'warm-anvil'));
    assert.deepEqual(outcome.facts, [
      { operation: 'floor-recovery', before: 31, after: 31 + recovery },
      { operation: 'blessing-expired', modifierId: 'warm-anvil', modifierFloor: 21, scope: 'floor' },
    ]);
    return { recovery, expired: ['warm-anvil'] };
  });
  return cases;
}
