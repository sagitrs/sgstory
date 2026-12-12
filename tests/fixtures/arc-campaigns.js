import { createArc, stepArc, quoteArc, arcPublic, arcTower } from '../../src/engine/arc-run.js';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { inspectTowerPlay } from '../../src/engine/tower-combat.js';
import { attackDamage, getEnemyIntent } from '../../src/engine/effects.js';
import { choose } from '../../tools/overhaul/policies.mjs';
import { chooseMiningAction } from './saboteur-policy.js';

// Seed 0, duel branch, tactical mining yields minor ore on the F22 game door.
const games = { 'dig-live': 22, 'dig-choice': 22, 'cup-live': 21, 'forge-live': 23 };
const verb = (verbId, entityId = null, selection) => ({ type: 'VERB', verbId, entityId,
  ...(selection !== undefined && { selection }) });

function reached(name, v, last) {
  switch (name) {
    case 'quick': return true;
    case 'fork': return v.doors.length > 1;
    case 'bardin': return v.choices.some(c => c.picker?.verbId === 'lend-a-hand');
    case 'shop': return v.scene === 'shop';
    case 'rescue': return v.pending?.kind === 'contract' && v.row === 6;
    case 'dig-live': case 'cup-live': case 'forge-live':
      return v.scene === 'minigame' && last.verbId !== 'mg-start';
    case 'dig-choice': return v.pending?.kind === 'deploy';
    case 'recall': return v.row === 5 && v.scene === 'fight' && v.recall.eligibleIds.length > 0;
    case 'endpoint-denied': return v.scene === 'endpoint' && v.contract.material && !v.contract.canDeliver;
    case 'endpoint-ready': return v.contract?.canDeliver;
    case 'clear-draft': return v.scene === 'clear';
    case 'legacy': case 'refit': return v.pending?.kind === name;
    case 'letter1': case 'letter2': case 'letter3': return v.letter?.act === Number(name.at(-1));
    case 'f24': case 'f27': case 'f28': case 'f29': return v.scene === 'fight' && v.depth === 'tower:' + name.slice(1);
    default: throw Error('Unknown campaign ' + name);
  }
}

function next(name, v, tower) {
  const leg = tower.activeLeg;
  const scene = leg?.scene;
  const policy = name === 'rescue' ? 'recover' : ['clear-draft', 'endpoint-denied', 'dig-live', 'dig-choice'].includes(name) ? 'duel' :
    name.startsWith('letter') || name.startsWith('f2') ? 'mixed' : 'escort';
  if (!v.pending) {
    if (name === 'refit') {
      const help = v.choices.find(c => c.picker?.verbId === 'lend-a-hand');
      if (help) return verb('lend-a-hand', 'bardin', { upgrade: [help.picker.ids[0]] });
    }
    if (name === 'endpoint-denied' && v.scene === 'endpoint') return verb('freight', v.contract.itemId);
    if (v.depth === 'tower:' + games[name] && v.row === 6) {
      if (v.doors.length) return verb('select-node', v.choices.find(c => c.args.gameId).intent.entityId);
      if (v.scene === 'event') return v.choices.find(c => c.intent?.verbId === 'mg-start').intent;
      if (v.scene === 'minigame') {
        if (name === 'cup-live') return verb('mg-drink', 'keeper');
        if (name === 'forge-live') return verb('mg-coal');
        const [op, slot, cell, rot] = chooseMiningAction(scene.view, 'tactical');
        return verb(op, slot == null ? null : String(slot), cell == null ? undefined : { cell, ...(rot != null && { rot }) });
      }
    }
  }
  const combat = scene?.combat, player = combat?.player;
  const targets = combat?.enemies.filter(e => e.hp > 0).map(e => ({
    id: e.id, hp: e.hp, block: e.block, statuses: e.statuses,
    incoming: e.id === scene.sidecar.stunTarget ? 0 : getEnemyIntent(e).effects.reduce((n, effect) =>
      n + (effect.type === 'attack' ? attackDamage(effect.amount, e, player) * (effect.hits ?? 1) : 0), 0),
  }));
  return choose(policy, { view: v, hand: combat?.hand, targets, offers: {
    deck: leg?.deck, draft: scene?.draft, guarded: scene?.inputs?.some(([op]) => op === 'arc-guard'),
    gold: leg && leg.principalLeft + leg.earnedLeft,
  }, inspect(id, target) {
    const { targetMode, reason, card, mode, cost, claspBlock, hpCostBreakdown, temperTargets } =
      inspectTowerPlay(scene, id, target, leg.combatItems);
    return { targetMode, reason, card, mode, cost, claspBlock, hpCostBreakdown, player, temperCount: temperTargets.length };
  } });
}

export function campaignCase(name, { job = 'warrior', seed = 0 } = {}) {
  const init = { campaignId: 'arc-fixture', seed, initialJobId: job, start: 'quick',
    loadout: { upgradedStarterIds: [], vaultCardIds: [], relicIds: [], activeKeepsake: null, principal: 0 } };
  const journal = makeArcJournal({ createArc, stepArc });
  const commands = [];
  let live = journal.begin(init);
  for (let i = 0; i < 3000; i++) {
    const v = arcPublic(live.state);
    if (reached(name, v, commands.at(-1))) {
      const { revision, depth, row, scene } = v;
      const entries = JSON.parse(live.pages[0]?.bytes ?? live.snapshot);
      return { init, commands, expected: { revision, depth, row, scene, pendingKind: v.pending?.kind ?? null,
        receiptDigest: (entries.entries ?? entries.tail).at(-1)?.receiptDigest ?? null } };
    }
    const intent = next(name, v, arcTower(live.state));
    const q = quoteArc(live.state, intent);
    if (!q.command) throw Error(name + ' ' + v.depth + ' ' + v.scene + ' ' + q.reasonKey);
    commands.push(q.command);
    live = journal.append(live.verified, q.command);
  }
  throw Error('Unreachable campaign ' + name);
}
