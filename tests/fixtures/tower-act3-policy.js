import assert from 'node:assert/strict';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { inspectTowerPlay, resolveTowerCardDef } from '../../src/engine/tower-combat.js';
import { dispatchWorldsV7Session } from '../../src/engine/tower-serialize.js';
import { currentTowerEvent, resolveTowerVerb, towerQuotes, towerReachable } from '../../src/engine/tower-run.js';
import { ACT3_FLOORS } from '../../src/worlds/tower-act3.js';
import { classifyTowerRelic, isTowerCardUpgradable, towerCardDefinition } from '../../src/worlds/tower-catalog.js';
import { instructionAllows } from '../../src/worlds/hamlet-rules.js';
import { depths as act2Depths, embark as embark2, loadoutFor as loadout2, prepareRetry, readyForAct2, toCamp as toCamp2 } from './tower-act2-policy.js';
import { at, fightAction, stamp, verb } from './tower-policy.js';

export const opt = Object.freeze({ maxAct: 3 });
export const depths = ACT3_FLOORS.map(pack => pack.depthId);
export const packOf = s => ACT3_FLOORS.find(pack => pack.id === s.activeLeg.packId);
export const socketOf = s => packOf(s).endpoint.targets[1].id;
export const resolve = (s, id, target, selection) => resolveTowerVerb(s, id, target, selection, opt);
export const step = (s, command, record) => dispatchWorldsV7Session(s, stamp(s, command), record, opt);
export const act = (s, ...args) => step(s, verb(...args));
export const embark = (s, id, loadout = {}, routeKind = 'chronicle') => act(s, 'embark', id, { loadout, routeKind });
export const end = { type: 'END_TURN' };
export const play = (cardInstanceId, targetId = null) => ({ type: 'PLAY_CARD', cardInstanceId, targetId });
export const select = (s, col = 0) => act(s, 'select-node', towerReachable(s).find(node => node.col === col).id);

export function readyForAct3(seed, hero, camp = readyForAct2(seed, hero)) {
  // The admission prefix is played through both previous acts, not patched.
  let s = camp;
  for (const depth of act2Depths) {
    for (let attempt = 0; !s.milestones.some(seal => seal.depthId === depth); attempt++) {
      assert.ok(attempt < 4, `Act II entry: ${hero}/${seed}/${depth}`);
      if (attempt) s = prepareRetry(s, 80);
      s = toCamp2(embark2(s, depth, loadout2(s, attempt ? Math.min(s.base.treasury, 100) : 0)), { deliver: true });
    }
  }
  return s;
}

const ratings = {
  'watchmans-clapper': 9, 'banner-rend': 8.5, 'last-stand-spike': 11, 'relief-guard-shield': 8,
  'seam-guard': 10, 'relay-step': 9, 'dawn-refrain': 11, 'lamplight-dressing': 10, 'split-palisade': 9, 'hold-the-gap': 11,
  'last-peal': 10, 'muffle-the-rope': 9, 'shoal-cut': 8, 'dew-reservoir': 10, 'spring-release': 10,
  'turning-pole': 9, 'sound-the-shallows': 11, 'moor-the-skiff': 10, 'scale-fold': 9, 'proofing-hammer': 8,
  'flash-boiler': 12, 'bellows-stance': 11, 'venom-flask': 11, 'war-drum': 10, 'second-wind': 10,
  'blade-flurry': 10, 'heavy-hand': 9, 'sundering-arc': 9, 'blade-dance': 10, 'dagger-flurry': 10, 'viper-strike': 9,
  'venom-blade': 9, 'noxious-cloud': 9, 'bouncing-venom': 8, footwork: 9, 'fan-of-knives': 8, 'leg-sweep': 8,
  'slag-bomb': 9, 'breaching-blow': 8, 'smoke-step': 8.5, neutralize: 8, strike: 5, defend: 5,
};
const value = id => ratings[id] ?? 6;
const best = (list, score) => [...list].sort((a, b) => score(b) - score(a))[0];
const eligible = (id, hero, noSelfHarm) => !noSelfHarm || !towerCardDefinition(id, hero).selfHpCost;
export function loadoutFor(s, { noSelfHarm = false, principal = 0 } = {}) {
  const { core, vaultCards, vaultRelics, tracks } = s.base;
  const faces = [...vaultCards, ...core.filter(card => card.upgraded)].filter(card => {
    const def = towerCardDefinition(card.cardId, s.heroId);
    return !def.masterwork && eligible(card.cardId, s.heroId, noSelfHarm) &&
      instructionAllows(tracks.instruction, { rarity: def.rarity === 'starter' ? 'common' : def.rarity, upgraded: card.upgraded });
  });
  const picks = faces.sort((a, b) => value(b.cardId) - value(a.cardId)).slice(0, 2);
  const relic = best(vaultRelics.filter(id => classifyTowerRelic(id).rarity === 'common'), id =>
    ({ 'spare-tongue': 5, 'wake-bead': 5, 'watch-glass': 4, 'cork-bracer': 3, 'bud-rattle': 2, 'ferry-weight': 2 }[id] ?? 0));
  return { principal, relicIds: relic ? [relic] : [], vaultCardIds: picks.filter(card => vaultCards.includes(card)).map(card => card.id),
    upgradedStarterIds: picks.filter(card => core.includes(card)).map(card => card.id) };
}

export function choose(s, id, selection) {
  const choice = currentTowerEvent(s)?.choices.find(choice => choice.id === id);
  assert.ok(choice, `missing ${id}`);
  return act(s, id, choice.target ?? null, selection);
}

export function policy(s, { deliver = false, noSelfHarm = false } = {}) {
  const leg = s.activeLeg, { scene, deck, combatItems } = leg;
  const { kind, draft } = scene;
  if (kind === 'fight') return fightAction({ scene, heroId: s.heroId, items: combatItems, act2: true, act3: true, noSelfHarm });
  if (kind === 'reward' || kind === 'clear') {
    const score = id => value(id) - 2 * deck.filter(c => c.cardId === id).length;
    const id = best(draft.filter(id => eligible(id, s.heroId, noSelfHarm)), score);
    const pick = id && score(id) >= (deck.length < 15 ? 7.5 : 8.5) ? id : null;
    return kind === 'reward' ? verb('draft', null, pick) : { type: 'RETURN', legId: leg.legId, reason: scene.outcome,
      confirmed: true, finalDraftCardId: pick, commissionRelicId: scene.commissionRelics[0] ?? null };
  }
  const [node] = towerReachable(s);
  if (node) return verb('select-node', node.id);
  if (kind === 'shop') return verb('pass'); // Leave all five fights' earnings available for freight + tribute.
  if (kind === 'rest') {
    const missing = s.base.maxHP - leg.hp;
    if (resolve(s, 'stillness').allowed && (missing > 8 || leg.depthId === 'tower:29')) return verb('stillness');
    const upgrade = best(deck.filter(card => isTowerCardUpgradable(card, s.heroId)), card => value(card.cardId));
    return missing <= 8 && upgrade ? verb('smith', null, upgrade.id) : verb('rest');
  }
  if (kind === 'endpoint') return deliver ? verb('deliver', socketOf(s)) : verb('duel', towerQuotes(s).duel.championId);
  if (kind === 'event') {
    const free = currentTowerEvent(s).choices.find(choice => !choice.cost?.length &&
      choice.effects.some(effect => effect.type === 'aid' || effect.type === 'heal') &&
      resolve(s, choice.id, choice.target ?? null).allowed);
    return free ? verb(free.id, free.target ?? null) : verb('pass');
  }
  if (kind === 'revisit') return verb('return');
  assert.fail(`unhandled Act III scene ${kind}`);
}

export function until(s, stop, options, observe) {
  for (let i = 0; i < 4000; i++) {
    if (stop(s)) return s;
    assert.ok(s.activeLeg, `${s.heroId}/${s.seed}: ${s.lastReturn?.reason} before checkpoint`);
    const command = policy(s, options);
    s = step(s, observe?.(s, command) ?? command);
  }
  assert.fail(`${s.heroId}/${s.seed}: Act III reached the step limit`);
}
export const toCamp = (s, options, observe) => until(s, x => !x.activeLeg, options, observe);
export const toRow = (s, row, options) => until(s, x => at(x, 'map', row), options);
export const safeDefense = def => !def.selfHpCost && def.effects.some(effect => effect.type === 'block');

const floorTotals = () => ({ duelFloors: 0, deliverFloors: 0, affordable0G: 0, emptyHanded: 0, defeats: 0,
  softLocks: 0, negativeEnergy: 0, lethalSelfPlay: 0, selfCostPlays: 0, heavyOpenings: 0, heavyDead: 0 });
const tally = (result, floor) => { for (const [key, value] of Object.entries(floor)) result[key] += value; };

function runFloor(s, depth, result, options, comparison) {
  const { heroId: hero, seed } = s;
  const { noSelfHarm, deliver } = options;
  let turn;
  const returned = toCamp(embark(s, depth, loadoutFor(s, { noSelfHarm })), { deliver, noSelfHarm }, (x, command) => {
    const leg = x.activeLeg, { scene } = leg;
    if ((noSelfHarm || comparison?.agrees) && scene.kind !== 'fight') {
      assert.ok(leg.deck.every(card => !towerCardDefinition(card.cardId, hero).selfHpCost));
    }
    if (at(x, 'endpoint')) {
      assert.equal(leg.lockedLoadout.principal, 0);
      assert.equal(leg.scheduledWinsThisLeg, 5);
      assert.ok(resolve(x, 'deliver', socketOf(x)).allowed, `${hero}/${seed}/${depth}: not solvent`);
      result.affordable0G++;
    }
    if (at(x, 'reward') || at(x, 'clear') && scene.draft.length) {
      assert.ok(scene.draft.some(id => safeDefense(towerCardDefinition(id, hero))));
      const chosen = scene.kind === 'reward' ? command.selection : command.finalDraftCardId;
      if (comparison && chosen && towerCardDefinition(chosen, hero).selfHpCost) comparison.agrees = false;
    }
    if (scene.kind !== 'fight') {
      if (command.type === 'VERB' && !resolve(x, command.verbId, command.entityId, command.selection).allowed) result.softLocks++;
      return;
    }
    const { combat } = scene, { player } = combat;
    if (player.energy < 0) result.negativeEnergy++;
    const turnKey = `${scene.origin.nodeId}:${combat.turn}`;
    if (turn !== turnKey) {
      turn = turnKey;
      for (const card of combat.hand.filter(card => towerCardDefinition(card.cardId, hero)?.heavy)) {
        result.heavyOpenings++;
        const def = resolveTowerCardDef(scene, card);
        const target = combat.enemies.find(enemy => enemy.hp > 0).id;
        if (inspectTowerPlay(scene, card.id, null, leg.combatItems).mode !== 'stance' &&
            inspectTowerPlay(scene, card.id, def.targetMode === 'single-enemy' ? target : null, leg.combatItems).reason) result.heavyDead++;
      }
    }
    if (command.type === 'PLAY_CARD') {
      const plan = inspectTowerPlay(scene, command.cardInstanceId, command.targetId, leg.combatItems);
      const costs = plan.hpCostBreakdown;
      if (plan.cost > player.energy) result.negativeEnergy++;
      if (costs.blockedByLethal || costs.hpAfter < 1) result.lethalSelfPlay++;
      if (plan.card.selfHpCost) {
        assert.ok(!noSelfHarm && !comparison?.agrees);
        result.selfCostPlays++;
      }
      assert.ok(!plan.reason, plan.reason);
    }
  });
  assert.ok(!returned.unlockedDepths.includes('tower:30'));
  if (!returned.lastReturn.earnedReturned && !returned.lastReturn.keptIds.length) result.emptyHanded++;
  if (returned.lastReturn.reason === 'defeat') {
    result.defeats++;
    return returned;
  }
  assert.equal(returned.lastReturn.reason, deliver ? 'deliver' : 'duel-win');
  assert.equal(returned.milestones.at(-1).depthId, depth);
  result[deliver ? 'deliverFloors' : 'duelFloors']++;
  return returned;
}

function campaignCohort(hero) {
  const stats = [false, true].map(noSelfHarm => ({ hero, noSelfHarm, seeds: 200, firstAttempt: 0, duel: 0, deliver: 0, ...floorTotals() }));
  // The seed cohort starts at F20 after Act II. Use a fixed rotation of
  // genuine, ungroomed admissions to vary the prior gear without simulating
  // the earlier acts 200 more times per hero. Only the Act III RNG seed is
  // varied here; codec witnesses use the original, replayable campaigns.
  const admissions = Array.from({ length: 8 }, (_, seed) => readyForAct3(seed, hero));
  for (let seed = 0; seed < 200; seed++) {
    const admission = admissions[Math.floor(seed / 2) % admissions.length];
    const camp = { ...admission, seed, ledgerHead: { ...admission.ledgerHead, pendingEntries: [] } };
    assert.equal(camp.nextCommissionNo, 1);
    const deliver = seed % 2 === 1;
    let normal = camp, safe = camp;
    for (const depth of depths) {
      if (normal.lastReturn?.reason === 'defeat' && safe.lastReturn?.reason === 'defeat') break;
      // The policies can only diverge over self-cost faces. When they start
      // on the same state and Normal drafts none, both make identical moves.
      // Otherwise run the strict policy from its own (unchanged) admission.
      const comparison = { agrees: normal === safe };
      if (comparison.agrees) assert.deepEqual(loadoutFor(normal), loadoutFor(safe, { noSelfHarm: true }));
      const floor = floorTotals();
      if (normal.lastReturn?.reason !== 'defeat') normal = runFloor(normal, depth, floor, { deliver, noSelfHarm: false }, comparison);
      tally(stats[0], floor);
      if (comparison.agrees) {
        safe = normal;
        tally(stats[1], floor);
      } else if (safe.lastReturn?.reason !== 'defeat') {
        safe = runFloor(safe, depth, stats[1], { deliver, noSelfHarm: true });
      }
    }
    for (const [i, s] of [normal, safe].entries()) {
      const result = stats[i];
      if (s.act3Complete) {
        result.firstAttempt++;
        result[deliver ? 'deliver' : 'duel']++;
        assert.deepEqual(s.milestones.at(-1), { depthId: 'tower:29', branch: 'act3', outcome: deliver ? 'deliver' : 'duel-win' });
      }
      assert.equal(s.nextCommissionNo, 1);
      assert.equal(s.openCommission, null);
      assert.deepEqual(s.base.tracks, camp.base.tracks);
    }
  }
  return stats;
}

if (!isMainThread && workerData?.act3CohortHero) parentPort.postMessage(campaignCohort(workerData.act3CohortHero));