import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createTraveler, dispatchTraveler, travelerTowerView } from '../../src/engine/traveler-run.js';
import { towerReachable, towerQuotes } from '../../src/engine/tower-run.js';
import { inspectTowerPlay } from '../../src/engine/tower-combat.js';
import { attackDamage, getEnemyIntent } from '../../src/engine/effects.js';
import { classifyTowerRelic, towerFloorPack } from '../../src/worlds/tower-catalog.js';
import { EXPEDITION_WORLDS } from '../../src/worlds/expedition-defs.js';
import { choose } from './policies.mjs';

const empty = () => ({ upgradedStarterIds: [], vaultCardIds: [], relicIds: [], activeKeepsake: null, principal: 0 });
const depth = floor => 'tower:' + floor;

function legacyView(tower, floor) {
  const leg = tower.activeLeg;
  const scene = leg?.scene.kind ?? 'camp';
  const choices = [];
  function offer(verbId, entityId) {
    choices.push({ enabled: true, intent: { type: 'VERB', verbId, entityId, confirmed: true } });
  }
  if (!leg) offer('embark', depth(floor));
  if (scene === 'endpoint') {
    const { endpoint } = towerFloorPack(leg.packId);
    offer('deliver', (endpoint ?? EXPEDITION_WORLDS[leg.world].endpoint).targets[1].id);
    offer('duel', towerQuotes(tower).duel.championId);
  }
  return { scene, job: tower.heroId, depth: depth(floor), row: leg?.scene.r, choices,
    doors: ['junction', 'map'].includes(scene) ? towerReachable(tower).map(({ id, type }) => ({ id, type })) : [] };
}

// Never pass through inspectTowerPlay's combat object, enemy definitions or a Tower projection.
function observe(view, tower) {
  const leg = tower.activeLeg;
  const scene = leg?.scene;
  const combat = scene?.combat;
  const player = combat?.player;
  const targets = combat?.enemies.filter(e => e.hp > 0).map(enemy => {
    const { id, hp, block, statuses } = enemy;
    const intent = getEnemyIntent(enemy);
    const incoming = id === scene.sidecar.stunTarget ? 0 : intent.effects.reduce((sum, effect) =>
      sum + (effect.type === 'attack' ? attackDamage(effect.amount, enemy, player) * (effect.hits ?? 1) : 0), 0);
    return { id, hp, block, statuses, intent, incoming };
  }) ?? [];
  const offers = {
    draft: scene?.draft, deck: leg?.deck ?? [],
    guarded: scene?.inputs?.some(([op]) => op === 'arc-guard'),
    gold: leg && leg.principalLeft + leg.earnedLeft,
    relics: !leg && tower.base?.vaultRelics?.filter(id => classifyTowerRelic(id).rarity === 'common'),
  };
  return { view, hand: combat?.hand ?? [], targets, offers,
    inspect(id, target) {
      const { targetMode, reason, card, mode, cost, claspBlock, hpCostBreakdown, temperTargets } =
        inspectTowerPlay(scene, id, target, leg.combatItems);
      return { targetMode, reason, card, mode, cost, claspBlock, hpCostBreakdown, player, temperCount: temperTargets.length };
    } };
}

const counters = () => ({ entries: 0, firstPass: 0, clears: 0, goldSpent: 0, goldRemaining: 0,
  guards: 0, energy: 0, damage: 0, guardedDamage: 0, aidSpent: 0, stamps: 0, smiths: 0, work: 0,
  duel: 0, escort: 0, plays: 0, turns: 0, shops: 0, purchases: 0, retries: 0 });

function simulate(api, seed, job, policy, retries) {
  const start = performance.now();
  const init = { seed, initialJobId: job, campaignId: 'matrix', ...(api && { start: 'quick', loadout: empty() }) };
  const commands = [], floors = {}, denials = {};
  const row = { seed, job, policy, lastFloor: 21, reason: 'stuck', attempted: 0, denied: 0, clear: false,
    plays: 0, turns: 0, retries: 0, shops: 0, stamps: 0, hpMin: Infinity, traceDigest: '' };
  let intent = null, error, failure, done = false, wallet = 0;
  try {
    let state = api ? api.createArc(init) : createTraveler(init);
    let entering = true, previousScene, lastCombatHP, guarded = false;
    while (true) {
      const tower = api ? api.arcTower(state) : travelerTowerView(state);
      const leg = tower.activeLeg;
      const view = api ? api.arcPublic(state) : legacyView(tower, row.lastFloor);
      if (done && !view.pending) {
        row.reason = 'complete';
        row.clear = true;
        break;
      }
      if (commands.length >= 20000) throw Error('Command limit exceeded');
      const f = floors[row.lastFloor] ??= counters();
      if (entering && view.scene !== 'camp') { f.entries++; entering = false; }
      if (view.scene === 'shop' && previousScene !== 'shop') { row.shops++; f.shops++; }
      previousScene = view.scene;
      wallet = (leg?.principalLeft ?? 0) + (leg?.earnedLeft ?? 0);
      const hp = leg?.scene.combat?.player.hp ?? leg?.hp ?? tower.base?.hp;
      if (hp != null) row.hpMin = Math.min(row.hpMin, hp);
      if (lastCombatHP != null && hp != null && hp < lastCombatHP) {
        f.damage += lastCombatHP - hp;
        if (guarded) f.guardedDamage += lastCombatHP - hp;
      }
      lastCombatHP = view.scene === 'fight' ? hp : null;
      if (view.scene !== 'fight') guarded = false;
      intent = choose(policy, observe(view, tower));
      if (!intent) break;
      row.attempted++;
      let receipts, command;
      if (api) {
        const q = api.quoteArc(state, intent);
        if (!q.allowed) {
          row.denied++;
          denials[q.reasonKey] = (denials[q.reasonKey] ?? 0) + 1;
          row.reason = ['contractRequired', 'buildRequired'].includes(q.reasonKey) ? 'contractRequired' : 'stuck';
          failure = q.reasonKey;
          break;
        }
        if (q.readOnly || !q.command) throw Error('Missing writable command');
        command = q.requiresConfirm ? { ...q.command, confirmed: true } : q.command;
        ({ state, receipts } = api.stepArc(state, command));
      } else {
        command = { ...intent, campaignId: state.campaignId, revision: state.revision };
        state = dispatchTraveler(state, command);
        receipts = state.ledgerHead.pendingEntries.at(-1).receipts;
      }
      commands.push(command);
      intent = null;
      if (command.type === 'PLAY_CARD') { row.plays++; f.plays++; }
      if (command.type === 'END_TURN') { row.turns++; f.turns++; }
      if (command.verbId === 'buy') f.purchases++;
      let close;
      for (const receipt of receipts) {
        const data = api ? receipt.data : receipt;
        if (receipt.kind === 'gold' && data.amount < 0) f.goldSpent -= data.amount;
        if (receipt.kind === 'stamp') { row.stamps++; f.stamps++; }
        if (receipt.kind === 'smith') f.smiths++;
        if (receipt.kind === 'work') f.work++;
        if (receipt.kind === 'guard') { f.guards++; f.energy++; guarded = true; }
        if (receipt.kind === 'aid') f.aidSpent += data.cost ?? 0;
        if (receipt.kind === 'return') close = data;
      }
      if (!close) continue;
      wallet = 0;
      if (close.hpBeforeAid != null) row.hpMin = Math.min(row.hpMin, close.hpBeforeAid);
      f.goldRemaining += (close.principalReturned ?? 0) + (close.earnedReturned ?? 0) - (close.firstKilnPay ?? 0) + (close.earnedLost ?? 0);
      if (close.reason === 'defeat' && lastCombatHP != null) {
        f.damage += lastCombatHP;
        if (guarded) f.guardedDamage += lastCombatHP;
      }
      lastCombatHP = null;
      guarded = false;
      entering = true;
      if (close.reason === 'defeat') {
        if (f.entries > retries) { row.reason = 'defeat'; break; }
        row.retries++;
        f.retries++;
      } else if (['deliver', 'duel-win'].includes(close.reason)) {
        f.clears++;
        // Cumulative first-pass credit stops permanently at the first defeat.
        if (!row.retries) f.firstPass++;
        f[close.reason === 'deliver' ? 'escort' : 'duel']++;
        if (row.lastFloor === 29) done = true;
        else row.lastFloor++;
      } else break;
    }
  } catch (e) {
    row.reason = 'error';
    error = e.message;
  }
  if (wallet) floors[row.lastFloor].goldRemaining += wallet;
  if (!Number.isFinite(row.hpMin)) row.hpMin = null;
  row.traceDigest = createHash('sha256').update(JSON.stringify([init, commands, intent])).digest('hex');
  const stats = { seed, job, policy, floors, denials, ms: performance.now() - start };
  const replay = row.clear ? null : { seed, job, policy, init, commands, deniedIntent: intent, reason: failure ?? row.reason, error };
  return { row, stats, replay };
}

export async function runMatrix(api, { rules, seeds, jobs, policies, retries, onCase }) {
  const start = performance.now();
  assert.ok(rules === 'worlds/8' ? api === null : rules === 'arc/1' && api);
  assert.ok([0, 2].includes(retries));
  assert.ok(seeds.every(Number.isInteger) && jobs.every(j => ['warrior', 'rogue'].includes(j)));
  assert.ok(policies.every(p => ['cash', 'accept-only', 'guard-only', 'recover', 'duel', 'escort', 'mixed'].includes(p)));
  const rows = [], cases = [], failures = [];
  const floors = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [21 + i, counters()]));
  for (const seed of seeds) for (const job of jobs) for (const policy of policies) {
    const { row, stats, replay } = simulate(api, seed, job, policy, retries);
    rows.push(row);
    cases.push(stats);
    if (replay) failures.push(replay);
    for (const [floor, values] of Object.entries(stats.floors)) {
      for (const key in values) floors[floor][key] += values[key];
    }
    await onCase?.(row);
  }
  failures.sort((a, b) => a.seed - b.seed || a.job.localeCompare(b.job) || a.policy.localeCompare(b.policy));
  for (const f of Object.values(floors)) {
    f.duelShare = f.clears ? f.duel / f.clears : 0;
    f.escortShare = f.clears ? f.escort / f.clears : 0;
  }
  const summary = { total: rows.length, clears: rows.filter(r => r.clear).length, floors, cases, failures, ms: performance.now() - start };
  return { rules, rows, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv.includes('--baseline')) {
  const jobs = ['warrior', 'rogue'];
  for (const count of [100, 200]) {
    const { rows, summary } = await runMatrix(null, { rules: 'worlds/8', seeds: Array.from({ length: count }, (_, i) => i),
      jobs, policies: ['cash'], retries: 0 });
    const averages = jobs.map(job => rows.reduce((sum, r) => sum + (r.job === job ? r.plays : 0), 0) / count);
    console.log(JSON.stringify({ count, total: summary.total, clears: summary.clears, averages, ms: summary.ms,
      jobs: jobs.map(job => ({ job, clears: rows.filter(r => r.job === job && r.clear).length })) }));
    if (process.argv.includes('--report')) console.log(JSON.stringify({ rules: 'worlds/8', rows, summary }));
    if (count === 100) {
      assert.equal(summary.clears, 200);
      assert.deepEqual(averages, [498.02, 711]);
    }
    assert.ok(rows.every(r => r.retries === 0 && (r.reason === 'defeat' || r.clear && r.lastFloor === 29)));
  }
}
