import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as api from '../../src/engine/arc-run.js';
import { runMatrix } from './matrix.mjs';
import { checkFrozen } from './frozen.mjs';

const policies = ['cash', 'accept-only', 'guard-only', 'duel', 'escort', 'recover', 'mixed'];
const args = Object.fromEntries(process.argv.slice(2).map(arg => {
  assert.match(arg, /^--(gate|seeds|jobs|out|retries|shard|merge)(=.+)?$/);
  return arg.slice(2).split('=');
}));
const out = args.merge ?? args.out;
assert.ok(out && ('gate' in args || args.merge));
mkdirSync(out, { recursive: true });
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const hash = value => createHash('sha256').update(value).digest('hex');
const policyHash = hash(['policies.mjs', 'matrix.mjs', 'run.mjs'].map(file => readFileSync(new URL(file, import.meta.url))).join('\n'));
const rules = 'arc/1';
const read = name => JSON.parse(readFileSync(join(out, name), 'utf8'));
const write = (name, value) => writeFileSync(join(out, name), JSON.stringify(value) + '\n');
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
  s = play(s, verb('embark', 'tower:22', { routeKind: 'chronicle', loadout: { principal } }));
  assert.equal(s.actor.activeLeg.principalLeft, principal);
  return { principal, ...denyDelivery(s) };
}

async function simulate(seed, job, policy, retries, witnesses) {
  const commands = [], clears = [], attempts = new Set(), delivered = new Set();
  let first, init, proof, boss, quoted, normal = 0, spent = 0, eligible = 0, affordable = 0, shops = 0, purchases = 0;
  let checkingShop = false, bought = false, guards = 0, damage = 0, energy = 0;
  const monitored = { ...api,
    createArc(input) { init = input; return api.createArc(input); },
    quoteArc(s, intent) {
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
          witnesses.boss = { init, commands: [...commands], boss };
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
      commands.push(cmd);
      const after = state.actor.activeLeg;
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
  const { rows: [row], summary } = await runMatrix(monitored, { rules, seeds: [seed], jobs: [job], policies: [policy], retries });
  const failure = summary.failures[0];
  const stats = summary.cases[0];
  if (row.clear && !row.retries && !witnesses[policy]) witnesses[policy] = { init, commands };
  if (failure?.reason === 'buildRequired') {
    assert.equal(failure.deniedIntent.op, 'guard');
    assert.equal(row.stamps, 1);
  }
  return { ...row, first: first ?? clears, clears, proof, boss, guards, energy, damage, eligible, affordable, shops, purchases,
    rescued: attempts.size, recovered: [...attempts].filter(k => delivered.has(k)).length, deliveries: delivered.size,
    floors: stats.floors, denial: failure?.reason, failure };
}

async function shard() {
  const range = /^(\d+)\.\.(\d+)$/.exec(args.seeds ?? '0..199');
  assert.ok(range && +range[2] >= +range[1]);
  const seeds = Array.from({ length: +range[2] - +range[1] + 1 }, (_, i) => +range[1] + i);
  const jobs = (args.jobs ?? 'warrior,rogue').split(',');
  const retries = Number(args.retries ?? 2);
  const parts = /^(\d+)\/(\d+)$/.exec(args.shard ?? '0/1');
  assert.ok(parts && +parts[1] < +parts[2] && new Set(jobs).size === jobs.length);
  const index = +parts[1], count = +parts[2];
  const config = { sha, policyHash, rules, jobs, retries, seeds, count };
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
  write('shard-' + index + '.json', { config, index, baseline: baseline.rows, rows, witnesses });
  if (!args.shard) merge();
}

function merge() {
  const files = readdirSync(out).filter(f => /^shard-\d+\.json$/.test(f));
  const { config } = read('shard-0.json');
  assert.deepEqual({ sha, rules, policyHash }, { sha: config.sha, rules: config.rules, policyHash: config.policyHash });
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
      gate(!stats.errors && stats.eligible > 0 && stats.affordable === stats.eligible && stats.energy === sum(list, 'guards'), label + ' integrity/economy');
      if (['cash', 'accept-only', 'guard-only'].includes(policy)) gate(!stats.deliveries && !stats.f29, label + ' delivery');
      if (policy === 'guard-only') gate(stats.denied >= n / 2, label + ' second guard');
      if (policy === 'duel') gate(stats.proofs === n && !!witnesses[job]?.boss, label + ' endpoint proofs');
      if (['duel', 'escort'].includes(policy)) {
        gate(stats.first21 >= n * .8 && stats.first23 >= n * .25 && stats.f23 >= n * .6 && stats.f29 >= n * .2 &&
          stats.clean > 0 && !!witnesses[job]?.[policy], label + ' playability');
      }
      if (policy === 'mixed') gate(list.some(r => r.clear && r.clears.length === 9 &&
        r.clears.every(floor => r.floors[floor][floor % 2 ? 'duel' : 'escort'] === 1)), label + ' handoffs');
      if (policy === 'recover') gate(stats.recovered === stats.rescued && count(r => r.recovered > 0) >= n / 2, label + ' rescue');
    }
    const totals = table.filter(t => t.job === job && ['duel', 'escort'].includes(t.policy));
    gate(Math.abs(totals[0].f29 - totals[1].f29) <= seeds.length * .35, job + ' route gap');
  }
  const summary = { config, full: full && jobs.length === 2 && config.retries === 2, table, floors, failures,
    cash99: rows.filter(r => r.policy === 'cash' && r.seed < 100 && r.clear).length };
  write('summary.json', summary);
  write('witnesses.json', witnesses);
  const keys = Object.keys(table.at(-1));
  const lines = [sha, keys.join('\t'), ...table.map(r => keys.map(k => r[k] ?? '-').join('\t')), 'Failures ' + JSON.stringify(failures)];
  writeFileSync(join(out, 'summary.txt'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
  if (failures.length) process.exitCode = 1;
}

checkFrozen();
if (args.merge) merge();
else await shard();
