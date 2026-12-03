import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { historicSaves } from '../../tests/fixtures/compat.js';
import { binary, chromiumVersion, clean, evidenceDir, exec, git, identity, repo, sha256, writeEvidence, writeJson } from './evidence.mjs';

const out = await evidenceDir({ empty: true });
const npm = exec('npm', ['-v']).trim();
const chromium = chromiumVersion();
const summary = { ...identity(), npm, chromium, chromiumBin: binary, fontconfig: process.env.FONTCONFIG_FILE ?? null,
  out, ok: false, gates: {} };
const env = { ...process.env };
// A headless Linux host may have a system bus but no login-session bus.
// Use the existing socket in that case instead of Chromium's broken autolaunch.
const systemBus = '/run/dbus/system_bus_socket';
if (!env.DBUS_SESSION_BUS_ADDRESS && (await stat(systemBus).catch(() => null))?.isSocket()) {
  env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${systemBus}`;
}
const read = file => readFile(join(out, file), 'utf8');
const json = async file => JSON.parse(await read(file));
const results = promisify(execFile);
async function run(command, args, log) {
  const invocation = [command, ...args];
  const options = { cwd: repo, env, maxBuffer: 16 * 1024 * 1024, timeout: 15 * 60_000 };
  let stdout, stderr;
  try { ({ stdout, stderr } = await results(command, args, options)); }
  catch (error) {
    await writeEvidence(out, log, `${JSON.stringify(invocation)}\n${error.stdout ?? ''}\n${error.stderr ?? ''}\n${error.message}\n`);
    throw new Error(`Command failed: ${JSON.stringify(invocation)}; see ${join(out, log)}`, { cause: error });
  }
  await writeEvidence(out, log, `${JSON.stringify(invocation)}\n${stdout}${stderr ? `\n[stderr]\n${stderr}` : ''}`);
  assert.doesNotMatch(stderr, /\bERROR:[^\n]+/, `unexpected Chromium process error: ${log}`);
  return stdout;
}
const node = (args, log) => run(process.execPath, args, log);
const long = (file, gate) => node([file, '--out', out], `${gate}.log`);
const baseline = '36877d209878053d2ca0eceeff3bd9f05fdeeaeb';
const branchBase = '0b75add6b18c085a1db8d959d969c7ac7d0114a2';

function tapCounts(stdout) {
  const count = key => {
    const row = stdout.match(new RegExp(`^# ${key} (\\d+(?:\\.\\d+)?)$`, 'm'));
    assert.ok(row, `Missing TAP ${key}`);
    return Number(row[1]);
  };
  const v = Object.fromEntries(['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo', 'duration_ms'].map(key => [key, count(key)]));
  assert.equal(v.tests, v.pass);
  for (const key of ['fail', 'skipped', 'cancelled', 'todo']) assert.equal(v[key], 0, key);
  return v;
}
async function gate(id, fn) {
  const started = performance.now();
  try {
    assert.equal(git('rev-parse', 'HEAD'), summary.sha, 'candidate SHA changed');
    const metrics = await fn();
    assert.equal(git('rev-parse', 'HEAD'), summary.sha, 'candidate SHA changed');
    clean();
    summary.gates[id] = { pass: true, metrics, elapsedMs: Math.round(performance.now() - started) };
    console.log(`${id} PASS`);
  } catch (error) {
    summary.gates[id] = { pass: false, error: error.stack, elapsedMs: Math.round(performance.now() - started) };
    console.error(`${id} FAIL — ${error.message}`);
  }
}

try {
  await gate('G1', async () => {
    const diff = git('diff', '--stat', `${baseline}..HEAD`);
    const contract = await readFile(join(repo, 'README.md'), 'utf8');
    const pkg = JSON.parse(await readFile(join(repo, 'package.json')));
    const manifest = JSON.parse(await readFile(join(repo, 'manifest.webmanifest')));
    let metrics, failure;
    try {
      clean();
      assert.equal(git('diff', '--name-only', `${branchBase}..HEAD`, '--', '.github/'), '', '.github changes are out of scope');
      assert.equal(pkg.version, '0.1.0');
      assert.equal(pkg.type, 'module');
      for (const key of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
        assert.deepEqual(pkg[key] ?? {}, {}, key);
      }
      assert.deepEqual([manifest.id, manifest.scope, manifest.start_url], ['./', './', './']);
      for (const text of ['Settings and local saves', 'Run History', 'online-first Web/PWA', 'cold offline launch or reload is not guaranteed']) assert.ok(contract.includes(text));
      const stdout = await run('npm', ['test'], 'G1-npm-test.log');
      metrics = tapCounts(stdout);
      assert.ok(metrics.pass >= 162);
      assert.ok(metrics.duration_ms < 60_000, 'npm test exceeded 1 minute');
      metrics.fixedPolicyWins = Object.fromEntries(['Warrior', 'Rogue'].map(hero => {
        const match = stdout.match(new RegExp(`${hero}: (\\d+)/50 wins`));
        assert.ok(match && Number(match[1]) >= 13, `${hero}: missing winnability proof`);
        return [hero.toLowerCase(), Number(match[1])];
      }));
      clean();
      return metrics;
    } catch (error) { failure = error.stack; throw error; }
    finally {
      await writeEvidence(out, 'G1-baseline.txt', `${JSON.stringify({ ...identity(), npm, chromium, metrics, failure }, null, 2)}\n` +
        `git rev-parse HEAD\n${summary.sha}\ngit rev-parse HEAD^{tree}\n${summary.tree}\nnode -v\n${process.version}\nnpm -v\n${npm}\n` +
        `git status --porcelain\n${git('status', '--porcelain')}\npackage.json\n${JSON.stringify(pkg, null, 2)}\n` +
        `git diff --stat ${baseline}..HEAD\n${diff}\nnpm test\n${await read('G1-npm-test.log').catch(() => 'see failure above')}\n`);
    }
  });
  // No concurrent work during the fast baseline. Afterward the CPU-only
  // arena may run alongside the browser gates; each writes separate evidence.
  const g2 = gate('G2', async () => {
    await long('tools/release/verify-g2.mjs', 'G2');
    const arena = await json('G2-arena.json'), v = await json('G2-invariants.json');
    return { ...arena.totals, baseReturns: arena.baseReturns, pairs: arena.winRateMatrix.length, streams: v.streams.length,
      steps: v.steps, replays: 2 * v.streams.length, printings: v.printings.length, corners: Object.keys(v.corners).length,
      fixedPolicyWins: summary.gates.G1.metrics?.fixedPolicyWins };
  });
  await gate('G3', async () => {
    await long('tests/browser/journeys.mjs', 'G3');
    const { wins, blankAttempts, explicitDefeats, retries, reloads, covered, chromiumErrors } = await json('G3-metrics.json');
    return { wins, blankAttempts, explicitDefeats, retries, reloads, covered, chromiumErrors };
  });
  await gate('G4', async () => {
    const suites = ['inspector', 'proportions', 'outcome', 'settings'];
    const browsers = join(out, 'G4-baselines');
    await mkdir(browsers);
    const failed = [];
    for (const suite of suites) {
      const dir = join(browsers, suite);
      await mkdir(dir);
      try { await node([`tests/browser/${suite}.mjs`, dir], `G4-${suite}.log`); }
      catch (error) { failed.push(error.message); }
    }
    try { await long('tests/browser/gestures.mjs', 'G4'); }
    catch (error) { failed.push(error.message); }
    assert.deepEqual(failed, []);
    const { cases, maxShiftPx, commands, errors } = await json('G4-worst-case.json');
    return { suites, cases, maxShiftPx, commands, chromiumErrors: errors.length };
  });
  await gate('G5', async () => {
    const receipt = { ...identity(), chromium, cases: [], chromiumErrors: null };
    try {
      receipt.unit = tapCounts(await node(['--test', 'tests/unit/compat.test.js'], 'G5-unit.log'));
      const dir = join(out, 'G5-screenshots');
      await mkdir(dir);
      await node(['tests/browser/compat.mjs', dir], 'G5-browser.log');
      receipt.chromiumErrors = 0;
      receipt.r3 = await json('G5-screenshots/R3-browser.json');
      receipt.cases = historicSaves.map(({ raw, ...entry }) => ({ ...entry, rawSha256: sha256(raw), seedType: typeof entry.initialSeed,
        reader: summary.sha, nextActionParity: true }));
      return { genuineSaves: receipt.cases.length, writers: [...new Set(receipt.cases.map(c => c.writer))], unitTests: receipt.unit.pass,
        ...receipt.r3, chromiumErrors: 0 };
    } catch (error) { receipt.failure = error.stack; throw error; }
    finally { await writeJson(out, 'G5-compat.json', receipt); }
  });
  await gate('G6', async () => {
    await long('tools/release/build-and-verify-g6.mjs', 'G6');
    const { files, fileHashes, art, licenseIncluded, zipSha256, mounts } = await json('G6-bundle.json');
    return { files: files.length, art, licenseIncluded, licenseSha256: fileHashes.LICENSE.sha256, zipSha256, mounts: Object.keys(mounts),
      httpGets: Object.values(mounts).reduce((sum, mount) => sum + mount.http.length, 0),
      chromiumErrors: Object.values(mounts).reduce((sum, mount) => sum + mount.unexpectedChromiumErrors, 0) };
  });
  await g2;
  summary.ok = Object.keys(summary.gates).length === 6 && Object.values(summary.gates).every(gate => gate.pass);
} finally {
  summary.finishedUtc = new Date().toISOString();
  summary.gates = Object.fromEntries(Object.entries(summary.gates).sort(([a], [b]) => a.localeCompare(b)));
  await writeJson(out, 'summary.json', summary);
  console.log(`Qualification ${summary.ok ? 'PASS' : 'FAIL'}: ${join(out, 'summary.json')}`);
  if (!summary.ok) process.exitCode = 1;
}
