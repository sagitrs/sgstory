import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createArc, stepArc } from '../../src/engine/arc-run.js';
import { G1c, G2c } from '../../src/engine/cup-version.js';
import { minigameRng } from '../../src/engine/minigames.js';
import { checkJob, simulate } from '../../tools/overhaul/e5-arc.mjs';

test('isolated gate counts only the seven policies and reports forced coverage separately', () => {
  const stdout = execFileSync(process.execPath, ['tools/overhaul/e5-arc.mjs', '--gate', '--seeds=0..0',
    '--jobs=warrior,rogue', '--retries=2'], { encoding: 'utf8' });
  const summary = JSON.parse(stdout.split('\n').find(line => line.startsWith('{')));
  const { config, full, failures, table, parity, cups } = summary;
  assert.deepEqual([config.schema, config.rules, config.startCup], ['worlds/10', 'arc/2', G2c]);
  assert.equal(full, false);
  assert.deepEqual(failures, []);
  assert.deepEqual([parity.samples, parity.doors, parity.nonCup], [14, 14, 14]);
  assert.equal(Object.keys(parity.late).length, 6);
  assert.ok(Object.values(parity.late).every(n => n > 0));
  for (const job of ['warrior', 'rogue']) {
    const rows = table.filter(r => r.job === job && r.policy !== 'v8 cash');
    assert.equal(rows.length, 7);
    assert.ok(rows.every(row => row.runs === 1));
    assert.ok(Object.values(cups[job].strategy).every(n => n === 0));
    assert.deepEqual(cups[job].forced, {
      entries: 7, normal: 24, dionysus: 1, reverse: 1, fog: 2, seal: 1, toll: 6, ward: 2,
      'claim/gold': 1, 'claim/card': 1, draw: 1, 'points-loss': 1, passout: 2, forfeit: 1, bridges: 1,
    });
  }
});

test('arc/2 witness replays with the original door salt and byte-identical non-cup rewards', async () => {
  for (const seed of [0, 2]) {
    const witnesses = {};
    const row = await simulate(seed, 'warrior', 'duel', 2, witnesses);
    const col = minigameRng(G1c, { seed, source: 'kiln:year0', r: 6, col: 0 }, 'door').nextInt(0, 1);
    assert.deepEqual([row.parity.arc1, row.parity.arc2], [col, col]);
    assert.ok(row.parity.drops > 0 && row.parity.junctions > 0);
    const { init, options, commands } = witnesses.boss;
    let modern = createArc(init, options), old = createArc(init);
    assert.deepEqual([modern.schema, old.schema], ['worlds/10', 'worlds/9']);
    assert.ok(commands.some(cmd => cmd.cupGameId === G2c && cmd.entityId === 'tower:22'));
    for (const { cupGameId, ...command } of commands) {
      const next = stepArc(modern, cupGameId ? { ...command, cupGameId } : command);
      const control = stepArc(old, command);
      assert.equal(JSON.stringify(next.receipts), JSON.stringify(control.receipts));
      modern = next.state;
      old = control.state;
    }
    assert.deepEqual(modern.actor, old.actor);
  }
});

test('gate accepts inclusive boundaries and rejects each broken threshold', () => {
  const table = ['cash', 'accept-only', 'guard-only', 'duel', 'escort', 'mixed', 'recover'].map(policy => ({
    job: 'rogue', policy, runs: 200, errors: 0, eligible: 200, affordable: 200, guards: 20, energy: 20,
    deliveries: 0, denied: 100, proofs: 200, first21: 160, first23: 50, f23: 120,
    f29: policy === 'duel' ? 40 : policy === 'escort' ? 110 : 0, clean: 1,
    alternating: 1, rescued: 101, recovered: 101, recoveryRuns: 100,
  }));
  const check = rows => checkJob('rogue', rows, { boss: {}, duel: {}, escort: {} }, 200);
  assert.deepEqual(check(table), []);
  for (const [policy, patch] of [
    ...['cash', 'accept-only', 'guard-only'].map(p => [p, { deliveries: 1 }]),
    ['guard-only', { denied: 99 }], ['duel', { proofs: 199 }], ['escort', { f29: 111 }],
    ['duel', { first21: 159 }], ['escort', { first23: 49 }], ['duel', { f23: 119 }],
    ['escort', { f29: 39 }], ['duel', { clean: 0 }], ['mixed', { alternating: 0 }],
    ['recover', { recovered: 100 }], ['recover', { recoveryRuns: 99 }], ['recover', { affordable: 199 }],
    ['recover', { energy: 19 }], ['mixed', { errors: 1 }], ['cash', { runs: 199 }],
  ]) assert.ok(check(table.map(row => row.policy === policy ? { ...row, ...patch } : row)).length, JSON.stringify(patch));
});
