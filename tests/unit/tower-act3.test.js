import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { getEnemyIntent } from '../../src/engine/effects.js';
import { createRng } from '../../src/engine/rng.js';
import { endTowerTurn, playTowerCard, previewTowerEndTurn, previewTowerPlay as previewPlay,
  resolveTowerCardDef, startTowerCombat } from '../../src/engine/tower-combat.js';
import { currentTowerEvent, dispatchTower, previewTowerPlay, previewTowerRunEndTurn, replayTowerFight,
  resolveTowerVerb, towerCommissionPacks, towerDestinations, towerMap, towerQuotes, towerStock } from '../../src/engine/tower-run.js';
import { decodeWorldsV7Snapshot, deserializeTower, projectSafeBridge6, sealTowerLedgerPages, serializeTower,
  verifyTowerLedgerChain } from '../../src/engine/tower-serialize.js';
import { ERA_ROWS } from '../../src/worlds/era-rules.js';
import { floorCardPack } from '../../src/worlds/floor-card-packs.js';
import { SUPPLY_ECHO_LOGISTICS } from '../../src/worlds/hamlet-commission-cards.js';
import { ACT3_BOUND_SKILLS, ACT3_FACTIONS, ACT3_FLOORS, ACT3_FREIGHT, ACT3_LOCAL_CARDS, ACT3_RELICS } from '../../src/worlds/tower-act3.js';
import { classifyTowerCard, classifyTowerRelic, isTowerCardUpgradable, TOWER_DEPTHS, towerCardDefinition,
  towerRelicDefinition, towerRoute } from '../../src/worlds/tower-catalog.js';
import { act, choose, depths, embark, end, loadoutFor, opt, packOf, play, readyForAct3, resolve, select, socketOf,
  safeDefense, step, toCamp, toRow, until } from '../fixtures/tower-act3-policy.js';
import { at, heroes, sceneOf, stamp, verb } from '../fixtures/tower-policy.js';

const dark = { maxAct: 2 };
const read = name => readFileSync(new URL(`../fixtures/worlds-v6/${name}.json`, import.meta.url), 'utf8');
const piles = ({ combat }) => [combat.hand, combat.drawPile, combat.discardPile, combat.exhaustPile, combat.powers].flat();
const curses = ['pain', 'doubt'];
const aidOf = ({ cardId }) => ACT3_BOUND_SKILLS.find(skill => skill.card.id === cardId)?.aid;
const aidCards = s => s.activeLeg.deck.filter(aidOf);
const entered = new Map();
function entry(hero, seed = 0) {
  const key = `${hero}:${seed}`;
  if (!entered.has(key)) entered.set(key, readyForAct3(seed, hero));
  return entered.get(key);
}
const raid = (s, depth, deliver = true) => toCamp(embark(s, depth, loadoutFor(s)), { deliver });
const door = (s, r, id) => {
  const map = toRow(s, r);
  const picked = [0, 1].map(col => select(map, col)).find(x => currentTowerEvent(x).id === id);
  assert.ok(picked, `missing ${id} in row ${r}`);
  return picked;
};
function roundTrip(s, inherited = [], rejectDark = false) {
  const maxPageBytes = 12 * 1024;
  const { state, sealedPages } = sealTowerLedgerPages(s, { maxPageBytes });
  const pages = [...inherited, ...sealedPages];
  const options = { ...opt, maxPageBytes, readPage: (_, index) => JSON.stringify(pages[index]) };
  const snapshot = serializeTower(state, options);
  const decoded = decodeWorldsV7Snapshot(snapshot, options).state;
  assert.ok(pages.length > 1);
  assert.deepEqual(decoded, state);
  if (rejectDark) assert.throws(() => decodeWorldsV7Snapshot(snapshot, { ...options, ...dark }), /unimplementedDepth/);
  return { state, decoded, snapshot, options, pages };
}
function assertQuote(s) {
  const { aid, duel, deliver } = towerQuotes(s);
  assert.equal(aid, aidCards(s).reduce((n, card) => n + (aidOf(card) === 'order' ? 1 : -1), 0));
  assert.ok(aid >= -2 && aid <= 2);
  assert.equal(duel.hp, packOf(s).fights.boss.enemies[0].maxHp - 6 * aid);
  assert.equal(deliver.gold, 45 + 5 * aid);
  assert.equal(deliver.freight, s.activeLeg.routeFreight ? 0 : 30);
  assert.equal(deliver.total, deliver.gold + deliver.freight);
  assert.equal(deliver.itemId, ACT3_FREIGHT.id);
  return { aid, duel, deliver };
}
test('frozen Act III registry: live depths, authored bilingual encounters and lore, safe drafts and shipped art', () => {
  const copy = { en: new Set(), 'zh-CN': new Set() }, ids = new Set(), archetypes = new Set(), art = new Set(), seen = new Set();
  const inspect = value => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    assert.ok(Object.isFrozen(value));
    if (value.art) art.add(value.art);
    Object.values(value).forEach(inspect);
  };
  const line = value => {
    for (const [locale, lines] of Object.entries(copy)) {
      assert.ok(typeof value[locale] === 'string' && value[locale].trim());
      assert.ok(!lines.has(value[locale]), value[locale]);
      lines.add(value[locale]);
    }
  };
  [ACT3_FLOORS, ACT3_FACTIONS, ACT3_LOCAL_CARDS, ACT3_BOUND_SKILLS, ACT3_RELICS, ACT3_FREIGHT].forEach(inspect);
  assert.deepEqual(Object.values(ACT3_FACTIONS).map(({ faction, name, emblem }) => [faction, name['zh-CN'], emblem]),
    [['humans', '人族', 'stitched-banner'], ['demons', '魔族', 'horned-bell']]);
  assert.deepEqual(ACT3_FLOORS.map(pack => pack.fights.boss.enemies[0].maxHp), [120, 134, 148]);
  const selfCosts = new Set(), injected = new Set();
  for (const { id, depthId, events, fights, cardIds } of ACT3_FLOORS) {
    assert.equal(TOWER_DEPTHS[depthId].implemented, true);
    assert.equal(towerRoute(depthId).sourcePackId, id);
    assert.equal(floorCardPack(id), undefined);
    assert.equal(fights.normal.length, 3);
    assert.equal(events.length, 4);
    const cards = cardIds.map(cardId => towerCardDefinition(cardId));
    cards.forEach(inspect);
    assert.ok(cards.filter(def => def.rarity === 'rare' && safeDefense(def)).length >= 2);
    cards.filter(def => def.selfHpCost).forEach(def => selfCosts.add(def.selfHpCost));
    function visitEnemy(enemy, partners) {
      assert.ok(ACT3_FACTIONS[enemy.faction] && enemy.name && enemy.nameZh && enemy.art);
      const signature = JSON.stringify([enemy.id, enemy.intents.map(intent => intent.effects), partners]);
      assert.ok(!archetypes.has(signature), enemy.id);
      archetypes.add(signature);
      for (const intent of enemy.intents) for (const effect of intent.effects.filter(effect => curses.includes(effect.cardId))) {
        assert.equal(depthId, 'tower:29');
        assert.equal(effect.type, 'add-card');
        assert.equal(effect.amount, 1);
        assert.match(intent.name, effect.cardId === 'pain' ? /Pain/ : /Doubt/);
        assert.match(intent.nameZh, effect.cardId === 'pain' ? /疼痛/ : /疑虑/);
        injected.add(effect.cardId);
      }
    }
    for (const fight of [...fights.normal, fights.elite, fights.boss]) for (const enemy of fight.enemies) {
      visitEnemy(enemy, fight.enemies.filter(other => other !== enemy).map(other => other.id));
    }
    assert.ok(!fights.repeatIntent.effects.some(effect => curses.includes(effect.cardId)));
    assert.ok(events.some(event => event.hostileEdges.length === 2 && event.cast.some(person =>
      event.cast.some(other => other !== person && other.group === person.group && other.combatProfile))));
    for (const scene of events) {
      assert.ok(!ids.has(scene.id));
      ids.add(scene.id);
      assert.match(scene.intro.en, /^[^.!?]+[.!?] [^.!?]+[.!?](?: [^.!?]+[.!?])?$/);
      [scene.title, scene.intro, ...scene.cast.flatMap(person => [person.name, person.lore]),
        ...scene.fixtures.flatMap(prop => [prop.name, prop.lore]), ...scene.choices.map(choice => choice.label),
        ...Object.values(scene.outcomes).map(({ text }) => text)].forEach(line);
      assert.ok(scene.choices.some(({ cost }) => cost.some(effect => effect.type === 'gold' && effect.amount < 0)));
      assert.ok(scene.choices.some(({ cost, effects }) => !cost.length && effects.every(e => ['aid', 'heal'].includes(e.type))));
      for (const person of scene.cast.filter(person => person.combatProfile)) visitEnemy(person.combatProfile, []);
    }
  }
  assert.equal(ids.size, 12);
  assert.deepEqual([...selfCosts].sort(), [1, 2, 3]);
  assert.deepEqual([...injected].sort(), ['doubt', 'pain']);
  for (const id of curses) {
    const def = towerCardDefinition(id);
    assert.ok(def.unplayable && def.combatOnly);
    assert.equal(classifyTowerCard({ cardId: id }), 'combat-curse');
    inspect(def);
  }
  for (const { card } of ACT3_BOUND_SKILLS) assert.equal(classifyTowerCard({ cardId: card.id }), 'floor-bound');
  for (const { id, faction, rarity, description } of ACT3_RELICS) {
    assert.ok(ACT3_FACTIONS[faction]);
    line(description);
    assert.deepEqual(classifyTowerRelic(id), { kind: 'ordinary', rarity, storyRare: false });
  }
  for (const path of art) {
    assert.match(path, /^\.\/assets\/art\/(?:enemies\/[^/]+|cards\/[^/]+|relics\/[^/]+|worlds\/(?:f21-kiln|f23-spire))\.webp$/);
    assert.ok(existsSync(new URL(`../../${path}`, import.meta.url)), path);
  }
});

for (const star of [0, 6]) test(`settled ${star}★ save: continue via Act II, then enter F27 without replaying Kiln`, () => {
  const imported = projectSafeBridge6(decodeWorldsV7Snapshot(read(`settled-${star}`)).state);
  const completed = readyForAct3(imported.seed, imported.heroId, imported);
  assert.equal(completed.act2Complete, true);
  assert.equal(completed.stars.kiln, star);
  assert.deepEqual(completed.milestones.map(seal => seal.depthId), ['tower:24', 'tower:25', 'tower:26']);
  const camp = deserializeTower(serializeTower(completed)); // historical save has no Act III action to reject
  assert.deepEqual(camp, completed);
  assert.ok(!towerDestinations(camp, dark).includes('tower:27') && !towerCommissionPacks(camp, dark).includes('act3:f27'));
  assert.ok(towerDestinations(camp).includes('tower:27') && towerCommissionPacks(camp).includes('act3:f27'));
  assert.equal(resolveTowerVerb(camp, 'embark', 'tower:27', undefined, dark).reasonKey, 'unimplementedDepth');
  assert.throws(() => dispatchTower(camp, stamp(camp, verb('embark', 'tower:27')), undefined, dark), /unimplementedDepth/);
  const leg = embark(camp, 'tower:27');
  assert.deepEqual(towerMap(leg).map(row => row.map(node => node.type)), ERA_ROWS);
  assert.ok(towerMap(leg).flat().every(node => !('event' in node || 'card' in node)));
  assert.equal(resolveTowerVerb(leg, 'recall', null, undefined, dark).reasonKey, 'unimplementedDepth');
  roundTrip(leg, [], true);
});

for (const hero of heroes) test(`${hero}: direct F20 unlock, 0G freight/tribute and dual F29 seals, no F30 or revisit mint`, () => {
  const camp = entry(hero);
  for (const deliver of [true, false]) {
    let s = camp;
    for (const [i, depth] of depths.entries()) {
      assert.ok(towerDestinations(s).includes(depth));
      assert.equal(resolveTowerVerb(s, 'embark', depth).allowed, true);
      if (depths[i + 1]) assert.equal(resolve(s, 'embark', depths[i + 1]).reasonKey, 'lockedDestination');
      const arrival = embark(s, depth, loadoutFor(s));
      assert.equal(assertQuote(arrival).aid, 0);
      const ready = until(arrival, x => at(x, 'endpoint'), { deliver }, x => {
        if (deliver && i === 0 && at(x, 'shop') && resolve(x, 'buy', 'good').allowed) {
          const offer = towerStock(x).find(({ kind }) => kind === 'good');
          assert.deepEqual([offer.id, offer.price], ['bell-clapper', 30]);
          return verb('buy', 'good');
        }
      });
      const quote = assertQuote(ready);
      assert.equal(ready.activeLeg.lockedLoadout.principal, 0);
      assert.equal(ready.activeLeg.scheduledWinsThisLeg, 5);
      assert.ok(ready.activeLeg.earnedLeft >= 90 - (ready.activeLeg.routeFreight ? 30 : 0));
      assert.ok(resolve(ready, 'deliver', socketOf(ready)).allowed);
      if (deliver) {
        let loaded = ready;
        if (i === 0) assert.equal(loaded.activeLeg.routeFreight, 'bell-clapper');
        if (i === 1) {
          loaded = act(ready, 'freight', 'bell-clapper');
          assert.equal(loaded.activeLeg.earnedLeft, ready.activeLeg.earnedLeft - 30);
          assert.equal(assertQuote(loaded).deliver.freight, 0);
        }
        s = act(loaded, 'deliver', socketOf(loaded));
      } else {
        const champion = quote.duel.championId;
        assert.equal(resolve(ready, 'duel', champion).params.attack.encounter.enemies[0].maxHp, quote.duel.hp);
        const pending = until(act(ready, 'duel', champion), x => at(x, 'clear'));
        assert.ok(!aidCards(pending).length);
        if (i < 2) assert.ok(towerDestinations(pending, opt).includes(depths[i + 1]));
        else assert.equal(pending.act3Complete, true);
        s = toCamp(pending);
      }
      const outcome = deliver ? 'deliver' : 'duel-win';
      const milestone = { depthId: depth, branch: 'act3', outcome };
      const route = s.chronicleLedger.routes[packOf(arrival).id];
      assert.equal(s.activeLeg, null);
      assert.equal(s.lastReturn.reason, outcome);
      assert.deepEqual(s.milestones.at(-1), milestone);
      assert.equal(s.ledgerHead.pendingEntries.filter(entry => entry.kind === 'milestone' && entry.depthId === depth).length, 1);
      assert.equal(route.clear, outcome);
      assert.deepEqual(route.rows.at(-1).receipt, [outcome]);
      assert.deepEqual(route.aids, []);
      assert.equal(route.routeFreight, null);
      assert.ok(!s.base.vaultCards.some(card => aidOf(card) || curses.includes(card.cardId)));
      assert.equal(resolve(s, 'salvage-relic', 'bell-clapper').allowed, false);
      const revisit = embark(s, depth);
      assert.ok(revisit.activeLeg.peaceful && at(revisit, 'revisit'));
      assert.equal(resolve(revisit, 'duel', quote.duel.championId).reasonKey, 'peacefulStop');
      assert.equal(resolve(revisit, 'deliver', socketOf(revisit)).reasonKey, 'peacefulStop');
      const returned = act(revisit, 'return');
      for (const key of ['base', 'stars', 'milestones', 'unlockedDepths', 'chronicleLedger', 'act3Complete']) assert.deepEqual(returned[key], s[key]);
      assert.deepEqual(returned.lastReturn.keptIds, []);
      assert.equal(returned.lastReturn.earnedReturned, 0);
      s = returned;
    }
    assert.equal(s.act3Complete, true);
    assert.deepEqual(s.unlockedDepths.slice(-3), depths);
    assert.ok(!towerDestinations(s, opt).includes('tower:30'));
    assert.equal(resolve(s, 'embark', 'tower:30').reasonKey, 'lockedDestination');
    const { state, options } = roundTrip(s);
    assert.throws(() => serializeTower({ ...state, act3Complete: false }, options), /runtime projection differs/);
  }
});

for (const hero of heroes) test(`${hero}: Act III Supply Echo uses only the four logistics cards and does not advance the campaign`, () => {
  const camp = entry(hero);
  assert.ok(towerCommissionPacks(camp, opt).includes('act3:f27') && !towerCommissionPacks(camp, opt).includes('act3:f28'));
  let s = embark(camp, 'act3:f27', loadoutFor(camp), 'commission');
  const doors = [];
  let drills = 0;
  for (const row of [3, 6]) {
    const map = toRow(s, row);
    const choices = [select(map, 0), select(map, 1)];
    doors.push(...choices.map(door => currentTowerEvent(door).id));
    const drill = choices.find(door => currentTowerEvent(door).id.endsWith('-drill'));
    s = drill ? choose(drill, 'drill') : act(choices[0], 'pass');
    if (drill) assert.equal(aidCards(s).length, ++drills);
  }
  assert.ok(drills > 0);
  assert.deepEqual(doors.sort(), SUPPLY_ECHO_LOGISTICS.map(card => card.id).sort());
  const paused = act(s, 'recall');
  assert.deepEqual(towerCommissionPacks(paused), ['act3:f27']);
  assert.deepEqual(towerCommissionPacks(paused, dark), []);
  assert.deepEqual(paused.openCommission.aids, []);
  assert.equal(resolve(paused, 'embark', 'act2:f26', { routeKind: 'commission' }).reasonKey, 'lockedDestination');
  const clear = toCamp(s, { deliver: true });
  assert.equal(clear.nextCommissionNo, camp.nextCommissionNo + 1);
  assert.equal(clear.openCommission, null);
  assert.equal(clear.lastReturn.reason, 'deliver');
  for (const key of ['chronicleLedger', 'milestones', 'unlockedDepths', 'act3Complete']) assert.deepEqual(clear[key], camp[key]);
  const found = clear.base.vaultRelics.find(id => !camp.base.vaultRelics.includes(id));
  assert.equal(towerRelicDefinition(found).world, 'act3');
  assert.equal(act(clear, 'salvage-relic', found).base.treasury - clear.base.treasury, 12);
  assert.ok(!clear.base.vaultCards.some(aidOf));
  roundTrip(clear);
});

for (const hero of heroes) test(`${hero}: rival Allies, aggro lock, both aid signs and costly trades without duplicate relics`, () => {
  const camp = entry(hero);
  const seam = door(embark(camp, depths[0], loadoutFor(camp, { principal: 50 })), 3, 'seam-under-seam');
  const trade = resolve(seam, 'learn-seam-guard', 'esa');
  assert.equal(trade.params.bargain.forecast[0].amount, -26);
  assert.equal(resolve(seam, 'pass').allowed, true);
  assert.throws(() => step(seam, trade.command), /confirmation required/);
  const bought = choose(seam, 'learn-seam-guard');
  assert.equal(bought.activeLeg.principalLeft, 24);
  assert.ok(bought.activeLeg.newCargo.some(spoil => spoil.card?.cardId === 'seam-guard'));
  const rivals = door(choose(seam, 'lace-the-hem'), 6, 'two-hands-one-rope');
  assert.deepEqual([assertQuote(rivals).aid, aidCards(rivals)[0].cardId], [1, 'shift-toll']);
  for (const [verbId, target] of [['talk', 'jus'], ['observe', 'bridge-knot']]) {
    const result = resolve(rivals, verbId, target);
    assert.ok(result.allowed && result.readOnly && result.command === null && result.lore.en && result.lore['zh-CN']);
  }
  for (const [target, ally, aidId, aid] of [['jus', 'kel', 'vigil-bell', 0], ['kel', 'jus', 'shift-toll', 2]]) {
    const forecast = resolve(rivals, 'attack', target).params.attack;
    assert.equal(forecast.ally.id, ally);
    assert.deepEqual(forecast.encounter.enemies.map(({ id }) => id), target === 'jus' ? ['rope-post-shield', 'stitch-watch'] : ['rope-post-vigil']);
    const fight = act(rivals, 'attack', target);
    assert.equal(sceneOf(fight).combat.hand[0].cardId, forecast.assistDef.id);
    assert.ok(!fight.activeLeg.deck.some(card => card.cardId === forecast.assistDef.id));
    const won = until(fight, x => at(x, 'map', 7));
    assert.equal(assertQuote(won).aid, aid);
    assert.equal(aidCards(won)[1].cardId, aidId);
    const recalled = act(fight, 'recall');
    const resumed = select(embark(recalled, depths[0]), sceneOf(fight).col);
    assert.equal(resolve(resumed, 'pass').reasonKey, 'eventAttackLocked');
    assert.equal(resolve(resumed, 'attack', ally).reasonKey, 'lockedAttackTarget');
    assert.equal(resolve(resumed, 'attack', target).allowed, true);
    assert.ok(!aidCards(resumed).length);
    if (aid === 2) {
      // End-to-end maximum tribute, no fees or principal carried into this leg.
      const free = door(embark(camp, depths[0], loadoutFor(camp)), 3, 'seam-under-seam');
      const second = door(choose(free, 'lace-the-hem'), 6, 'two-hands-one-rope');
      const ready = until(act(second, 'attack', target), x => at(x, 'endpoint'));
      assert.deepEqual([assertQuote(ready).aid, assertQuote(ready).deliver.total], [2, 85]);
      assert.equal(ready.activeLeg.lockedLoadout.principal, 0);
      assert.equal(act(ready, 'deliver', socketOf(ready)).lastReturn.reason, 'deliver');
    }
  }
  const paid = choose(rivals, 'buy-cork-fitting');
  const owned = paid.activeLeg.newCargo.filter(spoil => spoil.kind === 'relic').map(spoil => spoil.relicId);
  assert.deepEqual(owned.sort(), ['cork-bracer', 'watch-glass']);
  const returned = toCamp(paid, { deliver: true });
  for (const id of owned) {
    assert.equal(returned.base.vaultRelics.filter(own => own === id).length, 1);
    assert.equal(act(returned, 'salvage-relic', id).base.treasury - returned.base.treasury, 12);
  }
});

for (const hero of heroes) test(`${hero}: first-Rest opportunity is exclusive, ward stays for exactly one combat, and worlds/7 replay is exact`, () => {
  let camp = raid(entry(hero, 4), depths[0], false);
  assert.ok(['cork-bracer', 'names-in-brass'].every(id => camp.base.vaultRelics.includes(id)));
  camp = raid(camp, depths[1]);
  for (const track of ['rack', 'appraisal', 'appraisal', 'cauldron', 'bandaging']) camp = act(camp, 'upgrade-track', track);
  const loadout = { ...loadoutFor(camp), relicIds: ['cork-bracer', 'names-in-brass'] };
  const start = embark(camp, depths[2], loadout);
  const rest = until(start, x => at(x, 'rest', 8), {}, x => {
    // Take real authored hits so the test observes the full heal amount, not a cap at full HP.
    if (at(x, 'fight', 7) && sceneOf(x).combat.player.hp > camp.base.maxHP - 32) return end;
  });
  const heal = Math.ceil(camp.base.maxHP * 0.30);
  assert.ok(camp.base.maxHP - rest.activeLeg.hp >= heal + 4);
  assert.equal(rest.activeLeg.stillnessUsed, false);
  const pick = resolve(rest, 'stillness');
  assert.deepEqual(pick.params, { heal, curseImmunity: 1 });
  assert.equal(resolve(rest, 'rest').params.heal, heal + 4); // Cauldron only affects normal rest.
  const up = rest.activeLeg.deck.find(card => isTowerCardUpgradable(card, hero));
  assert.equal(resolve(rest, 'smith', null, up.id).params.heal, 3);
  assert.throws(() => step(rest, pick.command), /confirmation required/);
  for (const alternative of [verb('rest'), verb('smith', null, up.id), verb('pass')]) {
    const taken = step(rest, alternative);
    assert.equal(taken.activeLeg.stillnessUsed, true);
    assert.equal(taken.activeLeg.curseImmunity, 0);
    const later = until(taken, x => at(x, 'rest', 10));
    assert.equal(resolve(later, 'stillness').reasonKey, 'stillnessUsed');
  }
  const quiet = act(rest, 'stillness');
  assert.equal(quiet.activeLeg.hp, rest.activeLeg.hp + heal);
  assert.equal(quiet.activeLeg.curseImmunity, 1);
  assert.equal(quiet.activeLeg.stillnessUsed, true);
  assert.deepEqual(quiet.chronicleLedger.routes['act3:f29'].rows.at(-1).receipt, ['stillness']);
  const { decoded: pending, pages } = roundTrip(quiet);
  const recalled = act(pending, 'recall');
  const resumed = embark(recalled, depths[2]);
  assert.equal(resumed.activeLeg.curseImmunity, 0);
  assert.equal(resumed.activeLeg.stillnessUsed, false);

  let s = select(pending);
  assert.equal(s.activeLeg.curseImmunity, 0);
  assert.equal(sceneOf(s).tower.curseImmunity, 1);
  assert.deepEqual(replayTowerFight(s), sceneOf(s));
  s = step(s, end); // The reprise telegraphs a warm-up before the first injection.
  assert.equal(sceneOf(s).tower.curseImmunity, 1);
  assert.match(getEnemyIntent(sceneOf(s).combat.enemies[0]).name, /Pain/);
  const blocked = step(s, end);
  assert.equal(sceneOf(blocked).tower.curseImmunity, 0);
  assert.ok(!piles(sceneOf(blocked)).some(card => card.cardId === 'pain'));
  assert.deepEqual(replayTowerFight(blocked), sceneOf(blocked));
  s = until(blocked, x => at(x, 'endpoint'));
  assert.equal(s.activeLeg.curseImmunity, 0);
  s = act(s, 'duel', towerQuotes(s).duel.championId);
  assert.equal(sceneOf(s).tower.curseImmunity, 0);
  assert.equal(sceneOf(s).combat.player.statuses['morning-rite'], 1);
  assert.ok(!piles(sceneOf(s)).some(card => curses.includes(card.cardId)));
  for (let i = 0; i < 6; i++) s = step(s, end);
  const fight = sceneOf(s);
  assert.equal(fight.combat.player.statuses.strength, 7);
  assert.ok(fight.tower.hpLossCount > 0);
  assert.deepEqual(fight.tower.usedRelics, ['cork-bracer']);
  assert.deepEqual([...fight.tower.activeCurseIds].sort(), ['doubt', 'pain']);
  for (const id of curses) assert.equal(piles(fight).filter(card => card.cardId === id).length, 1);
  assert.ok(!s.activeLeg.deck.some(card => curses.includes(card.cardId)));
  const { state, decoded, snapshot, options } = roundTrip(s, pages);
  assert.deepEqual(deserializeTower(snapshot, options), decoded);
  assert.throws(() => deserializeTower(snapshot, { ...options, ...dark }), /unimplementedDepth/);
  assert.throws(() => serializeTower(state, { ...options, ...dark }), /unimplementedDepth/);
  assert.equal(verifyTowerLedgerChain(decoded, options.readPage, options), true);
  assert.deepEqual(replayTowerFight(decoded), fight);
  assert.deepEqual(previewTowerRunEndTurn(decoded), previewTowerRunEndTurn(state));
  const action = fight.combat.hand.map(card => play(card.id, resolveTowerCardDef(fight, card).targetMode === 'single-enemy'
    ? fight.combat.enemies[0].id : null)).find(({ cardInstanceId, targetId }) => previewTowerPlay(state, cardInstanceId, targetId).playable);
  assert.ok(action);
  assert.deepEqual(previewTowerPlay(state, action.cardInstanceId, action.targetId), previewTowerPlay(decoded, action.cardInstanceId, action.targetId));
  assert.deepEqual(step(decoded, action), step(state, action));
  assert.deepEqual(step(decoded, end), step(state, end));
});

test('a ward expires after even a curse-free fight, and recall or defeat cannot mint a Chronicle seal', () => {
  const camp = entry('warrior');
  const arrival = embark(camp, depths[0], loadoutFor(camp));
  const opening = select(arrival);
  const defeat = toCamp(opening, {}, x => at(x, 'fight') ? end : undefined);
  assert.equal(defeat.lastReturn.reason, 'defeat');
  assert.equal(defeat.lastReturn.earnedReturned, 0);
  assert.deepEqual(defeat.lastReturn.keptIds, []);
  const rest = until(arrival, x => at(x, 'rest', 8));
  const quiet = act(rest, 'stillness');
  const recalled = act(quiet, 'recall');
  for (const result of [defeat, recalled]) {
    assert.deepEqual(result.unlockedDepths, camp.unlockedDepths);
    assert.deepEqual(result.milestones, camp.milestones);
    assert.deepEqual(result.chronicleLedger.routes['act3:f27'].aids, []);
  }
  const fight = select(quiet);
  assert.equal(sceneOf(fight).tower.curseImmunity, 1);
  const endpoint = until(fight, x => at(x, 'endpoint'));
  assert.equal(endpoint.activeLeg.curseImmunity, 0);
  const duel = act(endpoint, 'duel', towerQuotes(endpoint).duel.championId);
  assert.equal(sceneOf(duel).tower.curseImmunity, 0);
});

const instance = (cardId, i = 0) => ({ id: `witness-${i}`, cardId, upgraded: false });
function combatWitness(heroId, encounter, cards, items = [], options = {}) {
  const maxHP = heroId === 'warrior' ? 80 : 70;
  return startTowerCombat({ heroId, items, hp: maxHP, maxHP, deck: cards.map(instance) }, { world: 'act3', r: 11 }, encounter,
    { visit: 'act3:witness', startRng: createRng(0), cards: ACT3_LOCAL_CARDS, ...options });
}
for (const hero of heroes) test(`${hero}: Morning Rite after Poison, actual piercing hits and pre-payment H, lethal refusal, Doubt after decay`, () => {
  const morning = ACT3_FLOORS[0].fights.boss;
  let fight = combatWitness(hero, morning, ['watchmans-clapper', 'defend']);
  fight = playTowerCard(fight, instance('watchmans-clapper').id);
  assert.equal(fight.combat.player.statuses.strength, undefined);
  const hasRite = structuredClone(fight);
  hasRite.combat.player.statuses.poison = 2;
  const alive = endTowerTurn(hasRite);
  assert.equal(alive.combat.player.hp, hasRite.combat.player.hp - 2);
  assert.equal(alive.tower.hpLossCount, 1);
  assert.equal(alive.combat.player.statuses.strength, 1);
  assert.equal(alive.combat.enemies[0].statuses['morning-rite'], 1);
  assert.equal(alive.combat.enemies[0].statuses.strength, undefined);
  hasRite.combat.player.hp = 2;
  const lethal = endTowerTurn(hasRite);
  assert.equal(lethal.combat.phase, 'defeat');
  assert.equal(lethal.combat.player.statuses.strength, undefined);
  assert.equal(lethal.tower.hpLossCount, 1);
  const warDrum = towerCardDefinition('war-drum');
  assert.deepEqual(warDrum.effects.map(effect => effect.status), ['ritual']);
  const classic = combatWitness(hero, morning, ['defend'], ['first-hammer']);
  assert.deepEqual(classic.combat.player.statuses, { ritual: 1 });
  assert.deepEqual(endTowerTurn(classic).combat.player.statuses, { ritual: 1, strength: 1 });

  const multi = ACT3_FLOORS[1].fights.boss;
  const cards = ['last-stand-spike', 'banner-rend', 'last-peal'];
  const bare = endTowerTurn(combatWitness(hero, multi, cards));
  const braced = endTowerTurn(combatWitness(hero, multi, cards, ['cork-bracer']));
  assert.deepEqual([bare.tower.hpLossCount, braced.tower.hpLossCount], [2, 1]);
  assert.equal(braced.combat.player.hp, bare.combat.player.hp + 4);
  assert.deepEqual(braced.tower.usedRelics, ['cork-bracer']);
  const target = bare.combat.enemies[0].id;
  assert.equal(previewPlay(bare, instance(cards[0]).id, target).targets[0].hpLoss, 10);
  assert.equal(previewPlay(braced, instance(cards[0]).id, target).targets[0].hpLoss, 8);
  fight = structuredClone(bare);
  fight.tower.hpLossCount = 3;
  fight.combat.cards.push(towerCardDefinition('pain'), towerCardDefinition('doubt'));
  fight.combat.hand.push(instance('pain', 3), instance('doubt', 4));
  fight.tower.activeCurseIds.push('pain', 'doubt');
  const spike = previewPlay(fight, instance('last-stand-spike').id, target);
  assert.deepEqual([spike.targets[0].hpLoss, spike.hpLossCountAfter], [12, 4]);
  const peal = previewPlay(fight, instance('last-peal', 2).id);
  assert.deepEqual([peal.targets[0].hpLoss, peal.hpLossCountAfter], [21, 5]); // H before its own HP and Pain payments.
  const afterPeal = playTowerCard(fight, instance('last-peal', 2).id);
  assert.equal(previewPlay(afterPeal, instance('last-stand-spike').id, target).targets[0].hpLoss, 14); // H capped at 4.
  fight.combat.player.hp = 2;
  const refused = previewPlay(fight, instance('banner-rend', 1).id, target);
  assert.deepEqual(refused.hpCostBreakdown, { bloodHp: 0, selfHp: 1, painHp: 1, hpBefore: 2, hpAfter: 2, blockedByLethal: true });
  assert.throws(() => playTowerCard(fight, instance('banner-rend', 1).id, target), /HP cost would be lethal/);
  assert.equal(fight.combat.player.hp, 2);
  assert.equal(fight.tower.hpLossCount, 3);
  fight.combat.player.statuses.weak = 1;
  const weak = previewTowerEndTurn(fight); // Next enemy intent guards, so it can't interfere with the test.
  assert.deepEqual([weak.doubtWeak, weak.nextTurnWeak], [1, 1]);
  assert.equal(endTowerTurn(fight).combat.player.statuses.weak, 1);

  const echo = ACT3_FLOORS[2].fights.normal.find(({ id }) => id === 'echo-hatch');
  fight = endTowerTurn(combatWitness(hero, echo, ['defend'], [], { curseImmunity: 1 }));
  assert.equal(fight.tower.curseImmunity, 0);
  assert.ok(!piles(fight).some(card => card.cardId === 'doubt'));
  // The second loop's injection is allowed, but a third cannot duplicate it.
  for (let i = 0; i < 6; i++) fight = endTowerTurn(fight);
  assert.equal(piles(fight).filter(card => card.cardId === 'doubt').length, 1);
});

test('200 fixed seeds per hero and mode: clean first-attempt Act III campaign clears', async () => {
  const cohorts = await Promise.all(heroes.map(hero => new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../fixtures/tower-act3-policy.js', import.meta.url), { workerData: { act3CohortHero: hero } });
    let stats;
    worker.once('message', report => { stats = report; });
    worker.once('error', reject);
    worker.once('exit', code => code === 0 && stats ? resolve(stats) : reject(new Error(`${hero} cohort worker exited ${code}`)));
  })));
  for (const result of cohorts.flat()) {
    result.heavyDeadHandRate = result.heavyOpenings ? result.heavyDead / result.heavyOpenings : null;
    console.log(JSON.stringify(result));
    assert.ok(result.firstAttempt >= (result.noSelfHarm ? 80 : 100));
    assert.ok(result.duel && result.deliver);
    assert.equal(result.firstAttempt + result.defeats, result.seeds);
    assert.deepEqual([result.softLocks, result.negativeEnergy, result.lethalSelfPlay], [0, 0, 0]);
    assert.ok(result.noSelfHarm ? result.selfCostPlays === 0 : result.selfCostPlays > 0);
  }
});
