import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as api from '../../src/engine/arc-run.js';
import { runMatrix } from './matrix.mjs';
import { checkFrozen } from './frozen.mjs';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { G1c, G2c } from '../../src/engine/cup-version.js';
import { towerMinigameEntry, towerStock } from '../../src/engine/tower-run.js';
import { PANTHEON_TRIALS } from '../../src/engine/pantheon-cup-duel.js';

const started = performance.now();
const main = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
const policies = ['cash', 'accept-only', 'guard-only', 'duel', 'escort', 'recover', 'mixed'];
const args = !main ? {} : Object.fromEntries(process.argv.slice(2).map(arg => {
  assert.match(arg, /^--(gate|seeds|jobs|out|retries|shard|merge)(=.+)?$/);
  return arg.slice(2).split('=');
}));
const out = args.merge ?? args.out;
if (main && out) mkdirSync(out, { recursive: true });
const sha = main && execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const hash = value => createHash('sha256').update(value).digest('hex');
const policyHash = hash(['policies.mjs', 'matrix.mjs', 'e5-arc.mjs'].map(file => readFileSync(new URL(file, import.meta.url))).join('\n'));
const rules = 'arc/2';
const options = { rules, startCup: G2c };
const read = name => JSON.parse(readFileSync(join(out, name), 'utf8'));
const write = (name, value) => out && writeFileSync(join(out, name), JSON.stringify(value) + '\n');
const id = ({ seed, job, policy }) => [seed, job, policy].join('/');
const verb = (verbId, entityId, selection) => ({ type: 'VERB', verbId, entityId, ...(selection && { selection }) });
const choice = (view, op) => view.choices.find(c => c.key.startsWith(op + '/'));
const play = (s, intent) => {
  const q = api.quoteArc(s, intent);
  assert.ok(q.allowed && q.command && !q.readOnly, q.reasonKey);
  return api.stepArc(s, q.command).state;
};

// Branch from an actual endpoint. Neither the denial nor the forced submission
// is allowed to publish a fact or change the input boundary.
function denyDelivery(state) {
  let view = api.arcPublic(state);
  assert.equal(view.row, 11);
  assert.equal(view.scene, 'endpoint');
  if (!view.contract.material) {
    state = play(state, verb('freight', view.contract.itemId));
    view = api.arcPublic(state);
  }
  assert.ok(view.contract.material && !view.contract.stamps.length);
  const intent = { ...verb('deliver', choice(view, 'deliver').key.split('/')[1]), confirmed: true };
  const before = JSON.stringify(state);
  const quote = api.quoteArc(state, intent);
  assert.equal(quote.allowed, false);
  assert.equal(quote.reasonKey, 'contractRequired');
  let facts = 0;
  assert.throws(() => api.stepArc(state, { ...intent, campaignId: state.campaignId, revision: state.revision },
    () => facts++), /contractRequired/);
  assert.equal(facts, 0);
  assert.equal(JSON.stringify(state), before);
  return { depth: view.depth, revision: state.revision, itemId: view.contract.itemId, intent, reason: quote.reasonKey, digest: hash(before) };
}

function reentry(s) {
  s = play(s, choice(api.arcPublic(s), 'duel').intent);
  for (let i = 0; i < 100 && s.actor.activeLeg; i++) s = play(s, { type: 'END_TURN' });
  assert.equal(s.actor.lastReturn.reason, 'defeat');
  const principal = Math.min(80, s.actor.base.treasury);
  s = play(s, { ...verb('embark', 'tower:22', { routeKind: 'chronicle', loadout: { principal } }), cupGameId: G2c });
  assert.equal(s.actor.activeLeg.principalLeft, principal);
  return { principal, ...denyDelivery(s) };
}

// Probe both event coordinates using the same ledger projection as arc-read,
// including for policies defeated before they reach the junction.
function cupColumn(state, game) {
  const tower = api.arcTower(state);
  const { activeLeg: leg, chronicleLedger: ledger } = tower;
  const route = ledger.routes[leg.routeKey];
  const projected = { ...route, rows: [...route.rows, { r: 6, done: false }] };
  const chronicleLedger = { ...ledger, routes: { ...ledger.routes, [leg.routeKey]: projected } };
  const entries = [0, 1].map(col => towerMinigameEntry({ ...tower, chronicleLedger,
    activeLeg: { ...leg, scene: { kind: 'event', r: 6, col } } }));
  assert.deepEqual(entries.filter(Boolean), [game]);
  return entries.indexOf(game);
}

function sameBytes(a, b) {
  assert.equal(JSON.stringify(a), JSON.stringify(b));
}

export async function simulate(seed, job, policy, retries = 2, witnesses = {}) {
  let legacy;
  const cup = cupCounts();
  const parity = { steps: 0, drops: 0, junctions: 0, late: {} };
  const commands = [], clears = [], attempts = new Set(), delivered = new Set();
  let first, init, proof, boss, quoted, normal = 0, spent = 0, eligible = 0, affordable = 0, shops = 0, purchases = 0;
  let checkingShop = false, bought = false, guards = 0, damage = 0, energy = 0;
  const monitored = { ...api,
    createArc(input) {
      init = input;
      legacy = api.createArc(input);
      const state = api.createArc(input, options);
      assert.equal(legacy.schema, 'worlds/9');
      assert.equal(state.schema, 'worlds/10');
      assert.equal(state.meta.cupGameId, G2c);
      parity.arc1 = cupColumn(legacy, G1c);
      parity.arc2 = cupColumn(state, G2c);
      assert.equal(parity.arc1, parity.arc2);
      return state;
    },
    arcPublic(s) {
      const view = api.arcPublic(s);
      if (view.depth === 'tower:21' && view.doors.some(d => d.type === 'minigame')) {
        const door = view.doors.find(d => d.type === 'minigame');
        assert.equal(view.choices.find(c => c.intent?.entityId === door.id).args.gameId, G2c);
        assert.equal(view.doors.indexOf(door), parity.arc2);
        const key = 'cup' + seed;
        if (seed < 3 && policy === 'duel' && !witnesses[key]) witnesses[key] = { init, options, commands: [...commands] };
      }
      if (view.doors.length) {
        sameBytes(view.doors, api.arcPublic(legacy).doors);
        parity.junctions++;
      }
      return view;
    },
    quoteArc(s, intent) {
      if (api.cupDeparture(s, intent)) intent = { ...intent, cupGameId: G2c };
      const q = api.quoteArc(s, intent);
      quoted = q.command;
      return q;
    },
    stepArc(s, cmd) {
      assert.deepEqual(cmd, quoted);
      quoted = null;
      const leg = s.actor.activeLeg;
      if (policy === 'duel' && leg?.scene.kind === 'endpoint') {
        if (leg.depthId === 'tower:21' && !proof) proof = denyDelivery(s);
        if (leg.depthId === 'tower:22' && !witnesses.boss) {
          boss = reentry(s);
          witnesses.boss = { init, options, commands: [...commands], boss };
        }
      }
      if (leg?.scene.kind === 'shop') {
        if (!checkingShop) {
          shops++;
          checkingShop = true;
          if (!spent && normal === 2 && leg.scene.r === 4) {
            eligible++;
            const prices = api.arcPublic(s).choices.filter(c => c.picker?.verbId === 'smith' || c.key.startsWith('buy/good/'));
            if (prices.some(c => c.enabled && c.cost.gold <= leg.earnedLeft + leg.principalLeft)) affordable++;
          }
        }
        if (!bought && (cmd.op === 'smith' || cmd.verbId === 'buy')) { purchases++; bought = true; }
      } else { checkingShop = false; bought = false; }
      const result = api.stepArc(s, cmd);
      const { state, receipts } = result;
      // The frozen policies pass the Cup event. Count actual openings only.
      if (cmd.verbId === 'mg-start' && state.actor.activeLeg.scene.gameId === G2c) cup.entries++;
      const { cupGameId, ...oldCommand } = cmd;
      const control = api.stepArc(legacy, oldCommand);
      legacy = control.state;
      assert.equal(state.rules, rules);
      sameBytes(receipts, control.receipts);
      parity.steps++;
      parity.drops += receipts.filter(r => ['gold', 'loot'].includes(r.kind)).length;
      const depth = leg?.depthId ?? state.actor.activeLeg?.depthId;
      if (depth >= 'tower:24') parity.late[depth] = (parity.late[depth] ?? 0) + 1;
      commands.push(cmd);
      const after = state.actor.activeLeg;
      if (after?.scene.draft) sameBytes(after.scene.draft, legacy.actor.activeLeg.scene.draft);
      if (after?.scene.kind === 'shop') sameBytes(towerStock(api.arcTower(state)), towerStock(api.arcTower(legacy)));
      if (!after || after.scene.kind !== 'fight') sameBytes(state.actor, legacy.actor);
      if (cmd.op === 'guard') {
        guards++;
        energy += leg.scene.combat.player.energy - after.scene.combat.player.energy;
      }
      if (leg?.scene.combat && s.meta.contracts[leg.routeKey]?.acceptedAt) {
        const hp = after?.scene.combat?.player.hp ?? after?.hp ?? state.actor.lastReturn.hpBeforeAid;
        damage += Math.max(0, leg.scene.combat.player.hp - hp);
      }
      for (const { kind, data, source } of receipts) {
        assert.ok(['tower', 'custody', 'escort', 'story'].includes(source) && data && kind);
        if (kind === 'gold' && data.amount < 0) spent -= data.amount;
        if (kind === 'win' && data.nodeKind === 'normal') normal++;
        if (kind === 'stamp' && policy === 'recover' && state.meta.contracts[leg.routeKey].stamps.length === 2) {
          assert.equal(state.meta.contracts[leg.routeKey].acceptedAt, 6);
          attempts.add(leg.routeKey);
        }
        if (kind === 'return') {
          spent = normal = 0;
          if (data.reason === 'defeat') first ??= [...clears];
          else {
            assert.ok(['deliver', 'duel-win'].includes(data.reason));
            clears.push(Number(leg.depthId.slice(6)));
            if (data.reason === 'deliver') delivered.add(leg.routeKey);
          }
        }
      }
      return result;
    },
  };
  // matrix's selector distinguishes Traveler from its injected Arc API. It
  // never creates an Arc itself or selects the generation of that API.
  const { rows: [row], summary } = await runMatrix(monitored, { rules: 'arc/1', seeds: [seed], jobs: [job], policies: [policy], retries });
  const failure = summary.failures[0];
  assert.notEqual(row.reason, 'error', id(row) + ' ' + failure?.error);
  assert.equal(parity.steps, commands.length);
  row.traceDigest = hash(JSON.stringify([options, init, commands, failure?.deniedIntent ?? null]));
  const stats = summary.cases[0];
  if (row.clear && !row.retries && !witnesses[policy]) witnesses[policy] = { init, options, commands };
  if (failure?.reason === 'buildRequired') {
    assert.equal(failure.deniedIntent.op, 'guard');
    assert.equal(row.stamps, 1);
  }
  return { ...row, cup, parity, first: first ?? clears, clears, proof, boss, guards, energy, damage, eligible, affordable, shops, purchases,
    rescued: attempts.size, recovered: [...attempts].filter(k => delivered.has(k)).length, deliveries: delivered.size,
    floors: stats.floors, denial: failure?.reason, failure };
}

async function shard() {
  const range = /^(\d+)\.\.(\d+)$/.exec(args.seeds ?? '0..199');
  assert.ok(range && +range[2] >= +range[1]);
  const seeds = Array.from({ length: +range[2] - +range[1] + 1 }, (_, i) => +range[1] + i);
  const jobs = (args.jobs ?? 'warrior,rogue').split(',');
  const retries = Number(args.retries ?? 2);
  assert.ok(jobs.every(job => ['warrior', 'rogue'].includes(job)) && new Set(jobs).size === jobs.length);
  assert.ok([0, 2].includes(retries));
  const workers = Math.min(18, availableParallelism(), seeds.length);
  if (!args.shard && workers > 1 && out) {
    await Promise.all(Array.from({ length: workers }, (_, i) => new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), { argv: [...process.argv.slice(2), '--shard=' + i + '/' + workers] });
      worker.on('error', reject);
      worker.on('exit', code => code ? reject(Error('Shard ' + i + ' failed')) : resolve());
    })));
    return merge();
  }
  const parts = /^(\d+)\/(\d+)$/.exec(args.shard ?? '0/1');
  assert.ok(parts && +parts[1] < +parts[2]);
  const index = +parts[1], count = +parts[2];
  const config = { sha, policyHash, rules, schema: 'worlds/10', startCup: G2c, jobs, retries, seeds, count };
  const rows = [], witnesses = {};
  const selected = seeds.filter(seed => seed % count === index);
  const baseline = await runMatrix(null, { rules: 'worlds/8', seeds: selected.filter(n => n < 100), jobs, retries: 0, policies: ['cash'] });
  for (const seed of selected) {
    for (const job of jobs) for (const policy of policies) {
      const result = await simulate(seed, job, policy, retries, witnesses[job] ??= {});
      if (result.reason === 'error' || result.reason === 'stuck') console.error(id(result), result.failure?.error, result.failure?.deniedIntent);
      rows.push(result);
    }
    console.log(index, seed, rows.length);
  }
  if (!out) return report(config, rows, baseline.rows, witnesses);
  write('shard-' + index + '.json', { config, index, baseline: baseline.rows, rows, witnesses });
  if (!args.shard) return merge();
}

function merge() {
  const files = readdirSync(out).filter(f => /^shard-\d+\.json$/.test(f));
  const { config } = read('shard-0.json');
  assert.deepEqual({ sha, rules, policyHash }, { sha: config.sha, rules: config.rules, policyHash: config.policyHash });
  assert.deepEqual([config.schema, config.startCup], ['worlds/10', G2c]);
  const { seeds, jobs, count } = config;
  assert.ok(seeds.length && new Set(seeds).size === seeds.length && seeds.every(Number.isInteger));
  assert.ok(jobs.length && new Set(jobs).size === jobs.length && jobs.every(job => ['warrior', 'rogue'].includes(job)));
  assert.ok(Number.isInteger(count) && count > 0 && [0, 2].includes(config.retries));
  assert.equal(files.length, count);
  const rows = [], baseline = [], witnesses = {};
  const coverage = new Set(), old = new Set();
  for (let i = 0; i < count; i++) {
    const part = read('shard-' + i + '.json');
    assert.equal(part.index, i);
    assert.deepEqual(part.config, config);
    for (const job of jobs) for (const [key, witness] of Object.entries(part.witnesses[job] ?? {})) {
      (witnesses[job] ??= {})[key] ??= witness;
    }
    for (const [list, target, seen] of [[part.rows, rows, coverage], [part.baseline, baseline, old]]) {
      for (const row of list) {
        assert.ok(row.seed % count === i && !seen.has(id(row)), 'duplicate or misplaced ' + id(row));
        seen.add(id(row));
        target.push(row);
      }
    }
  }
  for (const seed of seeds) for (const job of jobs) {
    for (const policy of policies) assert.ok(coverage.has(id({ seed, job, policy })), 'missing sample');
    if (seed < 100) assert.ok(old.has(id({ seed, job, policy: 'cash' })));
  }
  assert.equal(rows.length, jobs.length * seeds.length * policies.length);
  assert.equal(baseline.length, jobs.length * seeds.filter(n => n < 100).length);
  return report(config, rows, baseline, witnesses);
}

export function checkJob(job, table, witnesses, n) {
  const failures = [];
  const gate = (ok, name) => { if (!ok) failures.push(name); };
  const stats = policy => table.find(t => t.job === job && t.policy === policy);
  for (const policy of policies) {
    const row = stats(policy);
    const label = job + '/' + policy;
    if (!row || !n || row.runs !== n) {
      failures.push(label + ' samples');
      continue;
    }
    gate(row.errors === 0 && row.eligible > 0 && row.affordable === row.eligible &&
      row.energy === row.guards, label + ' integrity/economy');
    if (['cash', 'accept-only', 'guard-only'].includes(policy)) gate(row.deliveries === 0 && row.f29 === 0, label + ' delivery');
    if (policy === 'guard-only') gate(row.denied >= n / 2, label + ' second guard');
    if (policy === 'duel') gate(row.proofs === n && !!witnesses?.boss, label + ' endpoint proofs');
    if (['duel', 'escort'].includes(policy)) {
      gate(row.first21 >= n * .8 && row.first23 >= n * .25 && row.f23 >= n * .6 && row.f29 >= n * .2 &&
        row.clean > 0 && !!witnesses?.[policy], label + ' playability');
    }
    if (policy === 'mixed') gate(row.alternating > 0, label + ' handoffs');
    if (policy === 'recover') gate(row.recovered === row.rescued && row.recoveryRuns >= n / 2, label + ' rescue');
  }
  gate(Math.abs(stats('duel')?.f29 - stats('escort')?.f29) <= n * .35, job + ' route gap');
  return failures;
}

async function report(config, rows, baseline, witnesses) {
  const { jobs, seeds } = config;
  const failures = [], table = [], floors = {};
  const gate = (ok, name) => { if (!ok) failures.push(name); };
  const full = seeds.length === 200 && seeds.every((n, i) => n === i);
  const sum = (list, key) => list.reduce((n, row) => n + row[key], 0);
  const quantiles = list => {
    list.sort((a, b) => a - b);
    return [0.1, 0.5, 0.9].map(p => list[Math.floor((list.length - 1) * p)] ?? null);
  };
  for (const job of jobs) {
    const prior = baseline.filter(r => r.job === job);
    gate(prior.every(r => r.clear), job + ' v8');
    table.push({ job, policy: 'v8 cash', runs: prior.length, f29: prior.filter(r => r.clear).length });
    for (const policy of policies) {
      const list = rows.filter(r => r.job === job && r.policy === policy);
      const n = list.length;
      const count = fn => list.filter(fn).length;
      const stats = { job, policy, runs: n, first21: count(r => r.first.includes(21)), first23: count(r => r.first.includes(23)),
        f23: count(r => r.clears.includes(23)), f29: count(r => r.clear), clean: count(r => r.clear && !r.retries),
        deliveries: sum(list, 'deliveries'), denied: count(r => r.denial === 'buildRequired'), proofs: count(r => !!r.proof),
        rescued: sum(list, 'rescued'), recovered: sum(list, 'recovered'), affordable: sum(list, 'affordable'), eligible: sum(list, 'eligible'),
        energy: sum(list, 'energy'), damage: sum(list, 'damage'), purchases: sum(list, 'purchases'), shops: sum(list, 'shops'),
        errors: count(r => !['complete', 'defeat', 'contractRequired'].includes(r.reason)) };
      table.push(stats);
      const label = job + '/' + policy;
      floors[label] = Array.from({ length: 9 }, (_, i) => {
        const samples = list.flatMap(r => r.floors[21 + i] ?? []);
        return { floor: 21 + i, n: samples.length, plays: quantiles(samples.map(f => f.plays)), turns: quantiles(samples.map(f => f.turns)) };
      });
      stats.guards = sum(list, 'guards');
      stats.recoveryRuns = count(r => r.recovered > 0);
      stats.alternating = count(r => r.clear && r.clears.length === 9 &&
        r.clears.every((floor, i) => floor === 21 + i && r.floors[floor][floor % 2 ? 'duel' : 'escort'] === 1));
    }
    failures.push(...checkJob(job, table, witnesses[job], seeds.length));
  }
  const parity = {
    samples: rows.length,
    doors: rows.filter(r => [0, 1].includes(r.parity.arc1) && r.parity.arc1 === r.parity.arc2).length,
    nonCup: rows.filter(r => r.parity.steps === r.attempted - r.denied && r.parity.drops > 0).length,
    drops: rows.reduce((n, r) => n + r.parity.drops, 0),
    late: Object.fromEntries(Array.from({ length: 6 }, (_, i) => {
      const depth = 'tower:' + (24 + i);
      return [depth, rows.filter(r => r.parity.late[depth] > 0).length];
    })),
  };
  gate(parity.doors === rows.length && parity.nonCup === rows.length, 'door/drop parity');
  if (full) gate(Object.values(parity.late).every(n => n > 0), 'late floors');
  const cups = {};
  for (const job of jobs) {
    const strategy = cupCounts();
    for (const row of rows.filter(r => r.job === job)) {
      for (const key in strategy) strategy[key] += row.cup[key];
    }
    const { counts: forced, samples } = await forcedCoverage(job, witnesses[job] ??= {});
    witnesses[job].forced = samples;
    cups[job] = { strategy, forced };
  }
  const summary = { config, full: full && jobs.length === 2 && config.retries === 2, table, floors, failures, cups, parity, ms: performance.now() - started,
    cash99: rows.filter(r => r.policy === 'cash' && r.seed < 100 && r.clear).length };
  if (seeds.length >= 200) gate(summary.full, 'incomplete full gate');
  write('summary.json', summary);
  if (!out) console.log(JSON.stringify(summary));
  write('witnesses.json', witnesses);
  const keys = Object.keys(table.at(-1));
  const lines = [sha, keys.join('\t'), ...table.map(r => keys.map(k => r[k] ?? '-').join('\t')), 'Failures ' + JSON.stringify(failures)];
  if (out) writeFileSync(join(out, 'summary.txt'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
  if (failures.length) process.exitCode = 1;
}

function cupCounts() {
  return Object.fromEntries(['entries', 'normal', 'dionysus', ...PANTHEON_TRIALS, 'claim/gold', 'claim/card',
    'draw', 'points-loss', 'passout', 'forfeit', 'bridges'].map(key => [key, 0]));
}

// Fixed legal choices, independent of hidden tray values. Each pair is
// [reroll, slot], encoded as 0..2 for the original tray and 3..5 for a reroll.
const paths = [
  [0, '000', 'claim/gold'], [0, '000', 'claim/card'], [0, '2410', 'draw', 3],
  [0, '011', 'passout'], [1, '404401520', 'points-loss'], [2, '000', 'passout'], [0, '', 'forfeit'],
];

export async function forcedCoverage(job, witnesses = {}) {
  const counts = cupCounts(), samples = [];
  for (const [seed, picks, expected, doubleRound] of paths) {
    const key = 'cup' + seed;
    if (!witnesses[key]) {
      const extra = {};
      await simulate(seed, job, 'duel', 2, extra);
      witnesses[key] = extra[key];
    }
    const { init, commands } = witnesses[key];
    let state = api.createArc(init, options);
    for (const cmd of commands) state = api.stepArc(state, cmd).state;
    const door = api.arcPublic(state).doors.find(d => d.type === 'minigame');
    const actions = [];
    let settlement;
    function act(name, target = null) {
      const quote = api.quoteArc(state, typeof name === 'string' ? verb(name, target) : name);
      assert.ok(quote.allowed && quote.command, quote.reasonKey);
      actions.push(quote.command);
      const result = api.stepArc(state, quote.command);
      state = result.state;
      settlement = result.receipts;
    }
    act('select-node', door.id);
    if (state.meta.pending) act({ type: 'ARC', op: 'contract', accept: false });
    act('mg-start', G2c);
    assert.equal(state.actor.activeLeg.scene.gameId, G2c);
    counts.entries++;
    const { earnedLeft, deck } = state.actor.activeLeg;
    const view = () => state.actor.activeLeg.scene.view;
    const prize = view().prize.id;
    for (const digit of picks) {
      if (digit >= 3) act('mg-cup-reroll');
      act('mg-cup-lock');
      const { round, hand, choices, trialIds } = view();
      for (const trial of trialIds) counts[trial]++;
      if (round === doubleRound) {
        const card = choices['mg-cup-card'].find(id => hand[id[0]].id === 'dionysus');
        act('mg-cup-card', card);
      }
      act('mg-cup-take', String(digit % 3));
      const last = settlement.find(r => r.kind === 'minigame')?.data.last ?? view().last;
      assert.equal(last.mine.length, round === doubleRound ? 2 : 1);
      counts[last.mine.length === 2 ? 'dionysus' : 'normal']++;
    }
    if (!picks) act('mg-forfeit');
    if (expected.startsWith('claim/')) act('mg-claim', expected === 'claim/card' ? prize : 'gold');
    const audits = settlement.filter(r => r.kind === 'minigame');
    assert.equal(audits.length, 1);
    const { data } = audits[0];
    assert.equal(data.gameId, G2c);
    assert.equal(data.outcome, expected.startsWith('claim/') ? 'win' : expected);
    assert.equal(data.cardId, expected === 'claim/card' ? prize : undefined);
    assert.equal(data.curse, expected === 'passout' ? 'hungover' : undefined);
    const gold = (expected === 'claim/gold' ? 12 : expected === 'draw' ? 4 : 0) + (data.overkill ? 6 : 0);
    assert.equal(data.gold, gold);
    assert.equal(state.actor.activeLeg.earnedLeft, earnedLeft + gold);
    assert.deepEqual(state.actor.activeLeg.deck.slice(deck.length).map(c => c.cardId), [data.cardId, data.curse].filter(Boolean));
    assert.equal(data.xpGain, expected === 'forfeit' ? 0 : data.playerTipsy);
    assert.equal(state.meta.toleranceXP, data.xpGain);
    counts[expected]++;
    samples.push({ key, actions, expected, receipt: data });
  }
  const { init } = witnesses.cup0;
  const camp = play(api.createArc(init), verb('recall', null));
  assert.equal(camp.schema, 'worlds/9');
  const bridge = play(camp, { ...verb('embark', 'tower:21', { routeKind: 'chronicle' }), cupGameId: G2c });
  assert.deepEqual([bridge.schema, bridge.rules, bridge.meta.cupGameId], ['worlds/10', rules, G2c]);
  counts.bridges++;
  assert.ok(Object.values(counts).every(n => n > 0));
  return { counts, samples };
}

if (main) {
  checkFrozen();
  assert.ok('gate' in args || args.merge);
  assert.ok(!args.shard || out);
  if (args.merge) await merge();
  else await shard();
}
