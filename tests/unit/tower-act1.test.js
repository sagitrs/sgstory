import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { getEnemyIntent } from '../../src/engine/effects.js';
import { dealEraDoors } from '../../src/engine/world-era-map.js';
import { commitReturn, currentTowerEvent, hasTowerKilnSenateSeat, previewTowerRunEndTurn, quoteReturn, resolveTowerVerb,
  towerCommissionPacks, towerDestinations, towerDistrictSlots, towerDraft, towerReachable, towerStock } from '../../src/engine/tower-run.js';
import { BOX, FREQUENCY_JAM, LAB_RARES, ordinaryEraRelic, RING, RING_RARES } from '../../src/worlds/era-items.js';
import { FIRST_KILN_PAY } from '../../src/worlds/era-rules.js';
import { HAMLET_BUILDINGS } from '../../src/worlds/hamlet-rules.js';
import { FLOOR_CARD_PACKS, storyPackId } from '../../src/worlds/floor-card-packs.js';
import { TOWER_CARDS, TOWER_CURSES } from '../../src/worlds/tower-keywords.js';
import { commissionLogistics, SUPPLY_ECHO_LOGISTICS } from '../../src/worlds/hamlet-commission-cards.js';
import { TOWER_CATALOG, TOWER_DEPTHS, towerCardDefinition, towerRoute, classifyTowerCard } from '../../src/worlds/tower-catalog.js';
import { act, at, chisel, choose, districtHandback, embark, forgeStarter, heroes, loadoutFor, MASTERWORK,
  policy, recall, sceneOf, select, start, step, toCamp, until, verb } from '../fixtures/tower-policy.js';

const clear = (state, depth, deliver = false) => toCamp(embark(state, depth, loadoutFor(state)), { deliver });
const allows = (state, ...args) => resolveTowerVerb(state, ...args).allowed;
const leg = state => state.activeLeg;
const end = { type: 'END_TURN' };
const f21 = 'tower:21', f22 = 'tower:22', f23 = 'tower:23', marsh = 'side:marsh';
const healthy = (state, reserve = 0) => {
  while (state.base.treasury - reserve >= 20 && allows(state, 'infirmary-aid')) state = act(state, 'infirmary-aid');
  return state;
};

test('frozen independent catalog; all Tower card art reuses shipped WebPs; 2180G Hamlet cost', () => {
  assert.equal(TOWER_CATALOG.version, 'tower-catalog/1');
  assert.ok(Object.isFrozen(TOWER_CATALOG.routes['kiln:year20']));
  assert.deepEqual(Object.values(TOWER_DEPTHS).filter(d => !d.implemented).map(d => d.floor), [27, 28, 29]);
  for (const [depth, branch, pack] of [[f21, null, 'f21-3'], [f22, 'duel', 'f21-2'], [f22, 'deliver', 'f21-4'],
    [f23, 'duel', 'f21-1'], [f23, 'deliver', 'f21-5'], [marsh, null, 'f22-3']]) {
    assert.equal(towerRoute(depth, branch).sourcePackId, pack);
  }
  assert.equal(storyPackId('marsh', 3), 'f22-3');
  assert.equal(FLOOR_CARD_PACKS.filter(p => p.customSelectable).length, 11);
  assert.ok(FLOOR_CARD_PACKS.every(p => !p.rewardPool.worldCardIds.includes('scale-fold')));
  for (const { id } of [...TOWER_CARDS, ...TOWER_CURSES]) {
    const { art } = towerCardDefinition(id);
    assert.ok(existsSync(new URL(`../../${art}`, import.meta.url)), art);
  }
  assert.equal(classifyTowerCard({ cardId: 'overheat' }), 'combat-curse');
  assert.equal(HAMLET_BUILDINGS.flatMap(b => b.tracks).flatMap(t => t.costs).reduce((sum, cost) => sum + cost, 0), 2180);
});

test('atomic first payment at boss win, one return claim; shallow recall and revisits do not mint progress', () => {
  const initial = start();
  assert.deepEqual(towerDestinations(initial), [f21]);
  assert.deepEqual(towerCommissionPacks(initial), ['f21-3']);
  assert.equal(allows(initial, 'embark', f22), false);
  assert.equal(allows(initial, 'embark', f21, { principal: 201 }), false);
  const opening = select(embark(initial, f21, { principal: 40 }));
  const early = recall(opening);
  assert.deepEqual([early.lastReturn.earnedReturned, early.lastReturn.keptIds.length, early.base.treasury], [0, 0, 99]);
  assert.deepEqual(early.unlockedDepths, [f21]);
  const pending = until(opening, s => at(s, 'clear'));
  assert.equal(pending.firstPay, true);
  assert.equal(pending.base.treasury, 99 - 40 + FIRST_KILN_PAY);
  assert.deepEqual(pending.unlockedDepths, [f21, f22, marsh]);
  const { legId, reason, principalReturned, earnedReturned } = quoteReturn(pending);
  const claim = { legId, reason, revision: pending.revision };
  const camp = commitReturn(pending, claim);
  assert.equal(camp.base.treasury, 99 - 40 + principalReturned + earnedReturned);
  assert.equal(camp.lastReturn.firstKilnPay, FIRST_KILN_PAY);
  assert.throws(() => commitReturn(camp, claim), /stale/);
  const visit = embark(camp, f21);
  assert.deepEqual(towerDraft(visit), []);
  assert.equal(at(visit, 'revisit'), true);
  assert.equal(allows(visit, 'duel', 'colossus'), false);
  assert.equal(resolveTowerVerb(visit, 'deliver', 'crown-anvil').reasonKey, 'peacefulStop');
  assert.equal(resolveTowerVerb(visit, 'freight', 'sealed-forge-core').reasonKey, 'peacefulStop');
  assert.equal(resolveTowerVerb(visit, 'observe', 'crown-anvil').readOnly, true);
  const after = recall(visit);
  assert.deepEqual(after.base, camp.base);
  assert.deepEqual(after.milestones, camp.milestones);
  assert.deepEqual(after.stars, camp.stars);
  assert.equal(after.lastReturn.firstKilnPay, 0);
  let lost = toCamp(opening, {}, s => at(s, 'fight') ? end : null);
  assert.equal(lost.lastReturn.reason, 'defeat');
  assert.equal(lost.base.hp, 32);
  assert.deepEqual(lost.unlockedDepths, [f21]);
  lost = act(lost, 'infirmary-aid');
  assert.equal(lost.base.hp, 47);
  assert.equal(lost.base.treasury, 79);
});

for (const hero of heroes) {
  test(`${hero}: Duel history with mixed F22 Deliver; Marsh, split doors, Lab and Shop`, () => {
    const seed = hero === 'warrior' ? 3 : 5;
    let s = clear(start(seed, hero), f21);
    assert.equal(s.stars.kiln, 2);
    // Play the side-route from this same unlocked boundary. It does not touch
    // the Kiln branch or consume the direct F22 admission.
    const side = clear(s, marsh, true);
    assert.equal(side.stars.marsh, 4);
    assert.equal(side.chronicleLedger.cleared.marsh, true);
    assert.deepEqual(side.milestones, s.milestones);
    assert.equal(leg(embark(side, f22)).sourcePackId, 'f21-2');
    s = act(s, 'upgrade-track', 'instruction');
    const b = embark(s, f22, loadoutFor(s));
    assert.deepEqual([leg(b).depthId, leg(b).routeId, leg(b).sourcePackId], [f22, 'kiln:year10', 'f21-2']);
    s = toCamp(b, { deliver: true });
    assert.equal(s.stars.kiln, 1);
    assert.deepEqual(s.milestones, [{ depthId: f21, branch: 'duel', outcome: 'duel-win' }, { depthId: f22, branch: 'duel', outcome: 'deliver' }]);
    const give = s.base.vaultRelics.find(id => ordinaryEraRelic(id)?.faction === 'dwarven');
    assert.ok(give);
    s = act(act(s, 'upgrade-track', 'appraisal'), 'upgrade-track', 'appraisal');
    s = embark(s, f23, { ...loadoutFor(s), relicIds: [give] });
    assert.deepEqual([leg(s).routeId, leg(s).sourcePackId], ['kiln:year20', 'f21-1']);
    const door = (state, r, hint) => {
      const map = until(state, x => at(x, 'map', r));
      return select(map, towerReachable(map).find(n => n.hint === hint).col);
    };
    s = choose(door(s, 3, 'travel-pack'), 'take-box', { give });
    assert.ok(leg(s).deck.some(c => c.id === s.base.linkedJamId && c.cardId === FREQUENCY_JAM.id));
    s = choose(door(s, 6, 'copper-ring'), 'take-ring');
    assert.ok(leg(s).combatItems.includes(RING));
    s = toCamp(s);
    assert.equal(s.lastReturn.reason, 'duel-win');
    assert.equal(s.stars.kiln, 0);
    assert.ok(s.act1Complete && s.unlockedDepths.includes('tower:24'));
    assert.equal(s.epilogueRouteId, 'kiln:epilogue0');
    assert.equal(hasTowerKilnSenateSeat(s), false);
    assert.ok(resolveTowerVerb(s, 'embark', 'tower:24').allowed);
    assert.ok(towerDestinations(s).includes('tower:24'));
    assert.equal(resolveTowerVerb(s, 'embark', 'tower:24', undefined, { maxAct: 1 }).reasonKey, 'unimplementedDepth');
    assert.ok(!towerDestinations(s, { maxAct: 1 }).includes('tower:24'));
    assert.equal(towerDistrictSlots(s).filter(slot => !slot.used).length, 4);
    const lab = districtHandback(s, BOX);
    assert.ok(hasTowerKilnSenateSeat(lab));
    assert.equal(lab.base.linkedJamId, null);
    assert.equal(lab.base.vaultRelics.filter(id => LAB_RARES.includes(id)).length, 2);
    const shop = districtHandback(recall(lab), RING);
    assert.ok(RING_RARES.every(id => shop.base.vaultRelics.includes(id)));
    assert.deepEqual(recall(shop).lastReturn.consumedIds, [RING]);
  });

  test(`${hero}: Deliver history reaches New Order without a Cipher; telegraphed F23 Overheat`, () => {
    let s = clear(start(0, hero), f21, true);
    assert.equal(s.stars.kiln, 4);
    assert.equal(towerRoute(f22, s.kilnBranch).routeId, 'kiln:rebel1');
    s = clear(act(s, 'upgrade-track', 'instruction'), f22, true);
    assert.equal(s.stars.kiln, 5);
    let state = embark(s, f23, loadoutFor(s));
    assert.equal(leg(state).routeId, 'kiln:rebel2');
    state = until(state, x => at(x, 'endpoint'), { deliver: true });
    const ready = state;
    assert.equal(towerRoute(f23, s.kilnBranch).sourcePackId, 'f21-5');
    state = step(state, policy(state, { deliver: false }));
    assert.equal(sceneOf(state).combat.player.energy, 3);
    assert.ok(sceneOf(state).combat.hand.every(card => card.cardId !== 'overheat'));
    const boss = sceneOf(state).combat.enemies.find(foe => foe.definition.id === 'piston-colossus');
    const warning = boss.definition.intents[1];
    assert.match(warning.name, /Temper Plate \+ Overheat/);
    assert.match(warning.nameZh, /淬层 2.*过热.*弃牌堆加入一张过热/);
    assert.ok(warning.effects.some(effect => effect.status === 'temper-plate' && effect.amount === 2));
    let telegraph = false, drew = false;
    for (let i = 0; i < 100 && at(state, 'fight') && !drew; i++) {
      const command = policy(state);
      if (command.type === 'END_TURN') {
        const before = sceneOf(state);
        for (const enemy of before.combat.enemies) {
          const intent = getEnemyIntent(enemy);
          const inject = intent.effects.find(effect => effect.type === 'add-card' && effect.cardId === 'overheat');
          if (inject) {
            assert.match(intent.name, /Overheat/);
            assert.deepEqual(inject, { type: 'add-card', cardId: 'overheat', pile: 'discardPile', amount: 1 });
            telegraph = true;
          }
        }
        const forecast = previewTowerRunEndTurn(state);
        state = step(state, command);
        if (at(state, 'fight') && sceneOf(state).combat.hand.some(card => card.cardId === 'overheat')) {
          assert.equal(sceneOf(state).combat.player.energy, forecast.nextTurnEnergy - 1);
          drew = true;
        }
      } else state = step(state, command);
    }
    assert.ok(telegraph && drew);
    s = act(ready, 'deliver', 'crown-anvil');
    assert.equal(s.stars.kiln, 6);
    assert.equal(s.epilogueRouteId, 'kiln:epilogue6');
    assert.deepEqual(s.milestones.map(seal => seal.outcome), ['deliver', 'deliver', 'deliver']);
    const disclosure = resolveTowerVerb(embark(s, s.epilogueRouteId), 'observe', 'gauge');
    assert.ok(disclosure.readOnly);
    assert.match(disclosure.lore.en, /outgrown their supplies/);
    assert.ok(s.unlockedDepths.includes('tower:24') && !hasTowerKilnSenateSeat(s));
  });

  test(`${hero}: Masterwork acquisition, double forge, Lv2/Lv3 loans and recall deltas`, () => {
    let camp = forgeStarter(hero, 29);
    const original = chisel(camp.base.vaultCards);
    assert.equal(original.forgeRank, 2);
    const loadout = { vaultCardIds: [original.id], principal: 20 };
    const spec = { loadout };
    assert.equal(allows(camp, 'embark', f22, spec), false);
    camp = act(camp, 'upgrade-track', 'instruction');
    assert.equal(allows(camp, 'embark', f22, spec), false);
    camp = act(camp, 'upgrade-track', 'instruction');
    const otherRare = camp.base.vaultCards.find(card => card.cardId === 'flash-boiler');
    assert.equal(allows(camp, 'embark', f22, { loadout: { vaultCardIds: [original.id, otherRare.id] } }), false);
    let s = embark(camp, 'f21-3', loadout, 'commission');
    assert.equal(chisel(leg(s).deck).forgeRank, 0);
    assert.equal(chisel(s.base.vaultCards).forgeRank, 2);
    const field = until(s, x => currentTowerEvent(x)?.id === 'field-anvil', { shop: false }, x => {
      assert.ok(!towerDraft(x).includes(MASTERWORK));
      const doors = towerReachable(x);
      if (doors[0]?.type === 'event') {
        const { commissionNo, packId } = x.openCommission;
        const [a, b] = doors;
        const col = logisticsColumn(x.seed, commissionNo, packId, a.r);
        if (col >= 0) return verb('select-node', [a, b][col].id);
      }
    });
    s = choose(field, 'repair', { upgrade: [original.id] });
    assert.equal(chisel(leg(s).deck).forgeRank, 1);
    assert.equal(chisel(s.base.vaultCards).forgeRank, 2);
    assert.equal(leg(s).upgradeDeltas[0].forgeRankDelta, 1);
    s = until(s, x => at(x, 'rest', 8), { shop: false });
    s = act(s, 'rest', null, original.id);
    const [delta] = leg(s).upgradeDeltas;
    assert.equal(delta.forgeRankDelta, 2);
    assert.equal(chisel(recall(s).base.vaultCards).forgeRank, 2);
    const extracted = recall(s, { keptIds: [delta.id] });
    assert.equal(chisel(extracted.base.vaultCards).forgeRank, 4);
    assert.deepEqual(extracted.milestones, camp.milestones);
    assert.equal(towerCommissionPacks(extracted).length, 1);
    // Finance Lv3 from Chronicle rather than repeating Supply Echo rewards.
    let main = healthy(extracted, 80);
    main = toCamp(embark(main, f22, { ...loadoutFor(main), vaultCardIds: [original.id] }), { deliver: true, shop: false });
    if (main.base.treasury < 150) main = clear(main, marsh, true);
    main = act(main, 'upgrade-track', 'instruction');
    assert.equal(chisel(leg(embark(main, f23, { vaultCardIds: [original.id] })).deck).forgeRank, 4);
    const salvaged = act(main, 'salvage-card', original.id);
    assert.equal(salvaged.base.treasury - main.base.treasury, 15);
    assert.equal(chisel(salvaged.base.vaultCards), undefined);
  });
}

function logisticsColumn(seed, commissionNo, packId, r) {
  const offset = r === 3 ? 0 : 2;
  return commissionLogistics(seed, commissionNo, packId).slice(offset, offset + 2).findIndex(card => card.id === 'field-anvil');
}

function storyDoor(state, id) {
  const star = Number(leg(state).sourcePackId.at(-1));
  const i = dealEraDoors(state.seed, 'kiln', star).indexOf(id);
  assert.ok(i >= 0, id);
  return select(until(state, s => at(s, 'map', i < 2 ? 3 : 6), { shop: false }), i % 2);
}

test('Bardin upgrades Tower faces and permanently consumes a loaned Tower card in an ordered refit', () => {
  const pick = ['scale-fold', MASTERWORK];
  let camp = toCamp(embark(start(11), 'f21-3', { principal: 99 }, 'commission'), { shop: false }, s => {
    const offer = pick.find(id => towerDraft(s).includes(id) && !leg(s).deck.some(card => card.cardId === id));
    if (at(s, 'reward') && offer) return verb('draft', null, offer);
  });
  const scale = camp.base.vaultCards.find(card => card.cardId === 'scale-fold');
  const master = chisel(camp.base.vaultCards);
  assert.equal(master.forgeRank, 2);
  camp = act(act(camp, 'upgrade-track', 'instruction'), 'upgrade-track', 'instruction');
  const repair = storyDoor(embark(camp, f21, { vaultCardIds: [scale.id, master.id], principal: 60 }), 'patchwork-repairman');
  const tuned = choose(repair, 'lend-a-hand', { upgrade: [scale.id] });
  const delta = leg(tuned).upgradeDeltas.find(item => item.instanceId === scale.id);
  assert.ok(leg(tuned).deck.find(card => card.id === scale.id).upgraded);
  assert.ok(recall(tuned, { keptIds: [delta.id] }).base.vaultCards.find(card => card.id === scale.id).upgraded);

  // Exercise the exact deck safety boundary: four Defends and the Tower
  // attack are sufficient after scrapping Scale-Fold, but not the reverse.
  const deck = leg(repair).deck.filter(card => ['defend', 'scale-fold', MASTERWORK].includes(card.cardId));
  assert.equal(deck.length, 6);
  const minimum = { ...repair, activeLeg: { ...leg(repair), deck } };
  assert.equal(allows(minimum, 'refit', 'bardin', { remove: [scale.id], upgrade: [master.id] }), true);
  assert.equal(resolveTowerVerb(minimum, 'refit', 'bardin', { remove: [master.id], upgrade: [scale.id] }).reasonKey, 'unsafeRemainingDeck');

  const refit = choose(repair, 'refit', { remove: [scale.id], upgrade: [master.id] });
  const upgrade = leg(refit).upgradeDeltas.find(item => item.instanceId === master.id);
  assert.deepEqual([leg(refit).principalLeft, chisel(leg(refit).deck).forgeRank, upgrade.forgeRankDelta], [0, 1, 1]);
  assert.deepEqual(leg(refit).consumedLoans, [{ kind: 'card', id: scale.id }]);
  const audit = refit.ledgerHead.pendingEntries.findLast(entry => entry.kind === 'consume');
  assert.deepEqual(audit.consumed, leg(refit).consumedLoans);
  const returned = recall(refit, { keptIds: [upgrade.id] });
  assert.ok(!returned.base.vaultCards.some(card => card.id === scale.id));
  assert.equal(chisel(returned.base.vaultCards).forgeRank, 3);
  assert.deepEqual(returned.lastReturn.consumedIds, [scale.id]);
});

test('Chief Tech tunes a loaned Proofing Hammer; Torg refuses charity and consumes a loaned Thin Anvil Plate', () => {
  let camp = toCamp(embark(start(), f21, { principal: 99 }), { shop: false });
  assert.equal(camp.kilnBranch, 'duel');
  camp = toCamp(embark(camp, 'f21-2', loadoutFor(camp), 'commission'), { deliver: true, shop: false }, s => {
    if (at(s, 'reward') && towerDraft(s).includes('proofing-hammer') && !leg(s).deck.some(card => card.cardId === 'proofing-hammer')) {
      return verb('draft', null, 'proofing-hammer');
    }
  });
  const hammer = camp.base.vaultCards.find(card => card.cardId === 'proofing-hammer');
  let s = storyDoor(embark(camp, f22, { principal: 100, vaultCardIds: [hammer.id] }), 'chief-tech');
  s = choose(s, 'chief-upgrade', { upgrade: [hammer.id] });
  assert.ok(leg(s).deck.find(card => card.id === hammer.id).upgraded);
  s = until(s, x => at(x, 'shop'), { shop: false });
  const plate = 'thin-anvil-plate';
  const offer = towerStock(s).find(o => o.id === plate);
  s = until(act(s, 'buy', offer.slot), x => at(x, 'map', 6), { shop: false });
  camp = recall(s, { keptIds: [leg(s).newCargo.find(spoil => spoil.relicId === plate).id] });
  assert.ok(camp.base.vaultRelics.includes(plate));
  s = storyDoor(embark(camp, f22, { relicIds: [plate] }), 'trader');
  assert.deepEqual(leg(s).combatItems, [plate]);
  assert.equal(resolveTowerVerb(s, 'charity', 'torg').reasonKey, 'eligibleSalvageHeld');
  const sold = choose(s, 'salvage', { give: plate });
  assert.equal(leg(sold).earnedLeft, leg(s).earnedLeft + 100);
  assert.ok(!leg(sold).combatItems.includes(plate) && !sold.base.vaultRelics.includes(plate));
  assert.deepEqual(leg(sold).consumedLoans, [{ kind: 'relic', id: plate }]);
  assert.deepEqual(recall(sold).lastReturn.consumedIds, [plate]);
});

test('F22 shop offers Thin Anvil Plate; purchases debit principal, and returned relics stay opt-in', () => {
  const camp = clear(start(), f21, true);
  let s = until(embark(camp, f22, { principal: 60 }), x => at(x, 'shop'), { shop: false });
  const offer = towerStock(s).find(o => o.id === 'thin-anvil-plate');
  assert.ok(offer && !offer.unavailable);
  const before = leg(s).earnedLeft;
  s = act(s, 'buy', offer.slot);
  assert.equal(leg(s).principalLeft, 0);
  assert.equal(leg(s).earnedLeft, before - (offer.price - 60));
  s = toCamp(s, { deliver: true, shop: false });
  assert.ok(s.base.vaultRelics.includes(offer.id));
  assert.ok(!leg(embark(s, f23)).combatItems.includes(offer.id));
  assert.ok(sceneOf(select(embark(s, f23, { relicIds: [offer.id] }))).combat.modifiers.some(r => r.id === offer.id));
  assert.equal(act(s, 'salvage-relic', offer.id).base.treasury - s.base.treasury, 12);
});

test('Supply Echo authoring and clear rewards retain F20 logistics without milestones', () => {
  assert.equal(new Set(SUPPLY_ECHO_LOGISTICS.map(card => card.id)).size, 4);
  const camp = start();
  let s = embark(camp, 'f21-3', { principal: 80 }, 'commission');
  s = until(s, x => at(x, 'endpoint'), { deliver: true, shop: false });
  s = act(s, 'deliver', 'crown-anvil');
  assert.ok(sceneOf(s).commissionRelics.every(id => ordinaryEraRelic(id)?.rarity === 'common'));
  assert.deepEqual(sceneOf(s).commissionRelics.map(id => ordinaryEraRelic(id).faction), ['furnace-kin', 'dwarven']);
  s = recall(s, { commissionRelicId: sceneOf(s).commissionRelics[0] });
  assert.deepEqual(s.unlockedDepths, camp.unlockedDepths);
  assert.deepEqual(s.milestones, []);
  assert.equal(s.openCommission, null);
  assert.equal(s.nextCommissionNo, 2);
  assert.equal(s.lastReturn.firstKilnPay, 0);
});

test('200 fixed no-reroll seeds per hero: first-attempt Act I clears and recovery without commissions', () => {
  for (const hero of heroes) {
    const stats = { hero, firstAttempt: 0, duel: 0, deliver: 0, emptyHanded: 0, softLocks: 0, runsToClear: {} };
    for (let seed = 0; seed < 200; seed++) {
      let s = start(seed, hero), runs = 0;
      for (const depth of [f21, f22, f23]) {
        if (depth === f22 && s.base.treasury >= 60) s = act(s, 'upgrade-track', 'instruction');
        for (let retry = 0; retry < 4 && !s.milestones.some(seal => seal.depthId === depth); retry++) {
          if (retry) {
            // Leave tribute money in the outbound wallet when the only
            // unresolved node is the endpoint. Delivery doesn't need full HP.
            const pack = towerRoute(depth, s.kilnBranch).sourcePackId;
            const endpoint = s.chronicleLedger.routes[pack]?.rows.at(-1)?.r === 11;
            if (endpoint) {
              const outbound = loadoutFor(s);
              for (const card of s.base.vaultCards) {
                if (s.base.treasury >= 100) break;
                if (!outbound.vaultCardIds.includes(card.id)) s = act(s, 'salvage-card', card.id);
              }
            }
            s = healthy(s, endpoint ? 100 : 0);
          }
          assert.ok(towerDestinations(s).includes(depth));
          const principal = Math.min(s.base.treasury, retry ? 200 : 100);
          s = toCamp(embark(s, depth, loadoutFor(s, { principal })), { deliver: retry > 0 || seed % 2 === 1 }, x => {
            if (at(x, 'fight')) assert.ok(sceneOf(x).combat.player.energy >= 0);
          });
          runs++;
          if (s.lastReturn.earnedReturned === 0 && !s.lastReturn.keptIds.length) stats.emptyHanded++;
        }
        if (!s.milestones.some(seal => seal.depthId === depth)) break;
      }
      if (!s.act1Complete) stats.softLocks++;
      else {
        stats[s.kilnBranch]++;
        stats.firstAttempt += Number(runs === 3);
        stats.runsToClear[runs] = (stats.runsToClear[runs] ?? 0) + 1;
      }
      assert.equal(s.nextCommissionNo, 1);
      assert.equal(s.openCommission, null);
    }
    console.log(JSON.stringify(stats));
    assert.ok(stats.firstAttempt >= 100);
    assert.equal(stats.softLocks, 0);
  }
});
