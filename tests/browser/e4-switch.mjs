import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BASELINE_B_BUILD_ID } from '../../src/ui/release-client.js';
import { sites, instrument, assertGraph, inject, wait, host, client, story, slot,
  contend, holdAdmission, pending, endTurn, unlock } from '../fixtures/e4-switch.mjs';

const settings = '[data-control=open-settings]';
const action = name => '[data-release-action="' + name + '"]';
const panel = () => document.querySelector('dialog[open] [data-release-panel]')?.dataset.releasePanel;
const visible = (p, selector) => p.until(s => !!document.querySelector(s)?.getClientRects().length, selector);
const click = async (p, selector, twice = false) => {
  await visible(p, selector);
  await p.evaluate((s, twice) => {
    const control = document.querySelector(s);
    control.click();
    if (twice) control.click();
  }, selector, twice);
};
async function camp(p, url, pin) {
  const old = await p.evaluate(() => performance.timeOrigin);
  await p.command('Page.navigate', { url });
  await p.until(old => performance.timeOrigin !== old && !!window.__SG_RELEASE__, old);
  await visible(p, settings);
  await p.settled();
  assert.equal(await p.evaluate(() => history.state.pin), pin.buildId);
}
async function open(p) {
  await click(p, settings);
  await p.until(() => !!document.querySelector('dialog[open] [data-release-panel]'));
}
async function close(p) {
  await p.key('Escape');
  await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
  await p.until(() => !document.querySelector('dialog[open]'));
}
async function state(p, expected) {
  const observed = await wait(async () => {
    const value = await p.evaluate(panel);
    return value && !['idle', 'checking'].includes(value) && value;
  }, expected);
  assert.equal(observed, expected);
}
async function consent(p, target) {
  await state(p, 'verify');
  assert.equal(await p.evaluate(s => document.querySelector(s).dataset.releaseValue, action('verify')),
    String(target.total));
  await click(p, action('verify'), true);
  await p.until(() => !document.querySelector('[data-release-panel=verify]'));
}

function attest(pin) {
  return { buildId: pin.buildId, manifestSha256: pin.manifestSha256,
    capabilities: { worldsV1V2: true, customV1V2: true, replay: true, continuation: true } };
}

async function setEvidence(p, evidence) {
  await p.evaluate(evidence => {
    switchTrace.controller?.setEvidenceProvider?.(() => evidence ?? undefined);
  }, evidence);
}

async function check(site, p, current, target) {
  const start = site.ledger.length;
  await open(p);
  await click(p, action('check') + ',' + action('retry'), true);
  await state(p, 'verify');
  assert.ok(site.ledger.slice(start).filter(r => r.kind === 'verify').every(r =>
    r.path === target.manifestUrl || r.path === 'r/' + target.buildId + '/version.json'),
  'Asset download before consent');
  await consent(p, target);
  const status = await wait(async () => {
    const value = await p.evaluate(panel);
    return value !== 'checking' && value;
  }, 'full graph verification', 65000);
  assert.ok(['ready', 'blocked-unsafe'].includes(status), status);
  await assertGraph(site, p, start, current, target);
  return status;
}

async function audit(h, opts, site, p) {
  const before = await slot(p);
  site.origin.switchTo('B');
  site.operation = 'audit';
  await host(p);
  await setEvidence(p, attest(site.B));
  assert.equal(await check(site, p, site.A, site.B), 'ready', 'idle Camp Settings must offer Review');
  const sample = await p.evaluate(async () => {
    await document.fonts.ready;
    const root = document.querySelector('[data-release-panel=ready]');
    const { reads, writes, audio } = switchTrace;
    return { buildId: root.querySelector('code').textContent,
      nextBuildId: root.querySelector('[data-release-action=review]').dataset.releaseValue,
      text: root.innerText, font: getComputedStyle(root).fontFamily, frameMs: performance.now(),
      reads, writes, audio };
  });
  assert.notEqual(sample.buildId, sample.nextBuildId);
  assert.match(sample.text, opts.frame.locale === 'en' ? /Update ready/ : /新版已就绪/);
  assert.ok(sample.text.includes(sample.buildId.slice(0, 8)));
  const geometry = await h.geometry(p, action('review') + ',' + action('later'));
  const after = await slot(p);
  assert.equal(after, before);
  const row = await h.capture(p, opts.frame, { ...sample, ...geometry, prefix: opts.prefix,
    before, after, revision: 0, seed: 0, seedType: 'fixed', pace: 'standard',
    fixture: 'worlds/9 arc/1 Warrior start=camp', steps: ['Camp A', 'publish B', 'Settings', 'Check', 'Verify'],
    network: { requests: site.ledger.length, verified: site.ledger.filter(r => r.kind === 'verify').length } });
  assert.deepEqual(Object.keys(row), h.indexFields);
  return row.sha256;
}

async function faults(site, p) {
  const { A, B } = site;
  const before = await slot(p);
  for (const [fault, expected] of Object.entries({ '404': 'invalid', mime: 'invalid', corrupt: 'invalid',
    'stale-html': 'invalid', timeout: 'offline', drop: 'offline', 'stale-headers': 'offline' })) {
    site.operation = fault;
    if (fault === 'stale-headers') site.origin.switchTo('A');
    const clear = await inject(site, p, fault);
    try {
      await open(p);
      await click(p, action('check') + ',' + action('retry'));
      if (fault !== 'stale-headers') await consent(p, B);
      await state(p, expected);
      assert.equal(await p.evaluate(() => switchTrace.client.ready), null);
      await close(p);
      assert.equal(await p.evaluate(() => __SG_RELEASE__.buildId), A.buildId);
      assert.equal(await slot(p), before);
      await click(p, '[data-control=hamlet-vault]');
      await visible(p, 'dialog[open]');
      await close(p);
    } finally { await clear(); site.origin.switchTo('B'); }
  }
}

async function activate(site, p, target, status, failures) {
  const mark = site.ledger.length;
  const before = await slot(p);
  const length = await p.evaluate(() => history.length);
  if (status === 'ready') {
    await click(p, action('review'));
    await click(p, 'dialog[open] ' + action('switch'), true);
  } else {
    // Keep the UI failure fatal, but still diagnose the actual host handoff.
    failures.push('Idle Camp Settings rendered ' + status + ' instead of ready for ' + target.buildId);
    await close(p);
    await p.until(() => switchTrace.router.safeForUpdate());
    await p.evaluate(() => {
      const t = switchTrace;
      t.controller.activateReadyBuild().then(ok => { if (!ok) t.refused = t.client.status; });
    });
  }
  const outcome = await wait(() => p.evaluate(id => window.__SG_RELEASE__?.buildId === id
    ? 'activated' : window.switchTrace?.refused, target.buildId), 'immutable navigation');
  if (outcome !== 'activated') {
    failures.push('Controller activation refused after verification (' + outcome + ')');
    return false;
  }
  await visible(p, settings);
  await p.settled();
  const docs = site.ledger.slice(mark).filter(r => r.type === 'Document');
  assert.deepEqual(docs.map(r => r.path), [target.worlds]);
  assert.deepEqual(await p.evaluate(() => [history.length, history.state.pin, !!history.state.routeKey,
    location.href, switchTrace.reads.includes('sgstory.worlds.v1')]),
  [length, target.buildId, true, site.base + 'worlds.html#camp', true]);
  assert.equal(await slot(p), before);
  await host(p);
  return true;
}

async function promote(site, p, opts, worker, failures) {
  const { A, B, origin, base } = site;
  const start = Date.now();
  const peer = await p.newPage();
  await instrument(site, peer, 'pinned', { worker, locale: 'en' });
  await camp(peer, base + 'worlds.html#camp', A);
  await p.command('Page.bringToFront');
  site.operation = 'warm';
  await p.command('Page.navigate', { url: 'about:blank' });
  await p.until(() => location.href === 'about:blank');
  await camp(p, base + 'worlds.html#camp', A);
  await host(p);
  assert.equal(await p.evaluate(() => !!navigator.serviceWorker?.controller), worker);
  assert.ok(site.ledger.some(r => r.operationId === 'warm' && r.cache) ||
    await p.evaluate(() => performance.getEntriesByType('resource').some(r => r.deliveryType === 'cache')),
  'Expected a warm browser hit');
  assert.ok(origin.requests.some(r => r.responseHeaders?.['cache-control'] === 'public, max-age=600'));
  assert.equal(await p.evaluate(async () => (await (await fetch('version.json')).json()).buildId), A.buildId);
  origin.switchTo('B');
  site.operation = 'promote';
  await setEvidence(p, attest(B));
  let status = await check(site, p, A, B);
  assert.ok(Date.now() - start < 600000);
  if (worker) assert.ok(origin.requests.some(r => r.deployment === 'B' && r.source === 'A' &&
    r.pathname === site.prefix + 'version.json' && r.cache === 'HIT'));
  if (!opts.fast && !worker && status === 'ready') {
    await click(p, action('later'));
    await p.until(() => !document.querySelector('dialog[open]'));
    await open(p);
    assert.ok(!await p.evaluate(() => !!document.querySelector('dialog[open] [data-release-action=switch]')));
    await close(p);
    await p.evaluate(() => switchTrace.controller.cancel());
    status = await check(site, p, A, B);
  }
  if (!await activate(site, p, B, status, failures)) return;
  if (opts.fast) return;
  await peer.command('Page.bringToFront');
  const mark = site.ledger.length;
  await click(peer, '[data-control=camp-tavern]');
  await peer.until(() => location.pathname.endsWith('/tavern.html'));
  const lazy = site.ledger.slice(mark).filter(r => r.tab === 'pinned' && r.type === 'Script');
  assert.ok(lazy.some(r => A.hashes.has(r.path) && !B.hashes.has(r.path) &&
    !site.ledger.slice(0, mark).some(old => old.path === r.path)), 'Expected first A-only lazy module');
  assert.equal(await peer.evaluate(() => __SG_RELEASE__.buildId), A.buildId);
  await p.command('Page.bringToFront');
  origin.switchTo('A');
  site.operation = 'rollback';
  const baseline = A.buildId === BASELINE_B_BUILD_ID;
  if (baseline) {
    await client(p, B, false);
    await p.evaluate(() => { switchTrace.test.checkForUpdate().then(result => { switchTrace.refusal = result; }); });
    assert.equal(await wait(() => p.evaluate(() => switchTrace.refusal), 'reader refusal'), 'invalid');
    assert.equal(await p.evaluate(() => switchTrace.test.activateReadyBuild()), false);
    assert.equal(await p.evaluate(() => __SG_RELEASE__.buildId), B.buildId);
  }
  await setEvidence(p, undefined);
  await open(p);
  await click(p, action('check') + ',' + action('retry'));
  if (!baseline) await consent(p, A);
  await state(p, 'invalid');
  assert.equal(await p.evaluate(() => switchTrace.client.ready), null);
  await close(p);
  assert.equal(await p.evaluate(() => __SG_RELEASE__.buildId), B.buildId);
  if (baseline) {
    await p.command('Page.navigate', { url: 'about:blank' });
    await p.until(() => location.href === 'about:blank');
    await camp(p, base + 'worlds.html#camp', A);
    await host(p);
    return;
  }
  await setEvidence(p, attest(A));
  await activate(site, p, A, await check(site, p, B, A), failures);
}

export async function run(h, opts) {
  const failures = [];
  const results = [];
  for (const worker of opts.audit || opts.fast ? [false] : [false, true]) {
    const site = await sites(h, opts, worker);
    let contention;
    let p;
    try {
      p = await h.openChromium(h.binary, { url: site.base });
      await h.configure(p, opts.frame ?? { width: 1280, height: 800 });
      await instrument(site, p, 'main', { worker, locale: opts.frame?.locale ?? 'en', seed: story('camp') });
      await camp(p, site.base + 'worlds.html#camp', site.A);
      if (opts.audit) return await audit(h, opts, site, p);
      if (worker) await p.evaluate(async () => { await navigator.serviceWorker.ready; });
      await promote(site, p, opts, worker, failures);
      if (!opts.fast && !worker) {
        site.origin.switchTo('B');
        await setEvidence(p, attest(site.B));
        await supersede(site, p);
        await faults(site, p);
        contention = await unsafe(site, p);
      }
      // The passive JSON document used for BFCache has no favicon declaration.
      const bad = site.origin.requests.filter(r => !r.fault && r.status >= 400 && r.pathname !== '/favicon.ico');
      if (bad.length) failures.push(bad.length + ' unexpected HTTP errors, first ' + bad[0].pathname);
      results.push({ worker, requests: site.ledger.length, contention });
    } finally {
      await p?.close();
      await site.close();
      const name = 'switch-' + opts.ordinal + (worker ? '-sw' : '-online') + '.json';
      await writeFile(join(h.out, name), JSON.stringify({ browser: site.ledger, origin: site.origin.requests, contention, failures }));
    }
  }
  assert.deepEqual(failures, []);
  return results;
}

async function blocked(site, p, name, begin, finish) {
  site.operation = name;
  const gate = site.barrier(r => r.pathname === site.prefix + site.B.worlds &&
    r.requestHeaders['x-sgstory-verify'] === '1');
  try {
    await p.evaluate(() => {
      const t = switchTrace;
      t.outcome = null;
      const first = t.test.checkForUpdate();
      if (first !== t.test.checkForUpdate()) throw Error('Concurrent checks did not join');
      first.then(result => { t.outcome = result; });
    });
    await Promise.race([gate.arrived, new Promise((_, reject) =>
      setTimeout(() => reject(Error('Verification barrier ' + name)), 5000).unref())]);
    await begin();
    gate.release();
    await p.until(() => !!switchTrace.outcome);
    assert.deepEqual(await p.evaluate(async () => [switchTrace.outcome, switchTrace.router.safeForUpdate(),
      await switchTrace.test.activateReadyBuild(), !!switchTrace.acquired, __SG_RELEASE__.buildId]),
    ['ready', false, false, false, site.A.buildId], name);
  } finally {
    gate.release();
    await finish();
  }
}

async function safetyClient(p, current, target) {
  if (current.buildId === BASELINE_B_BUILD_ID) return client(p, current);
  const evidence = attest(target);
  await setEvidence(p, evidence);
  // E5 also exports a controller with checkForUpdate. Select the independent
  // client so the safety checks can run without a Settings consent dialog.
  await p.evaluate(async (pin, evidence) => {
    const prefix = document.baseURI + 'r/' + pin.buildId + '/js/';
    for (const { name, initiatorType } of performance.getEntriesByType('resource')) {
      if (initiatorType !== 'script' || !name.startsWith(prefix)) continue;
      const create = Object.values(await import(name)).find(f => typeof f === 'function' &&
        String(f).includes('activateReadyBuild') && String(f).includes('get ready()'));
      if (!create) continue;
      switchTrace.test = create({ ...pin, base: document.baseURI, evidenceFor: () => evidence,
        safeForUpdate: switchTrace.router.safeForUpdate,
        acquire() { switchTrace.acquired = true; return null; } });
      return;
    }
    throw Error('Missing compiled E5 release client');
  }, { buildId: current.buildId, manifestSha256: current.manifestSha256 }, evidence);
}

async function unsafe(site, p) {
  const { A, B, base, origin } = site;
  origin.switchTo('B');
  await safetyClient(p, A, B);
  await blocked(site, p, 'drawer', () => click(p, '[data-control=hamlet-vault]'), () => close(p));
  await p.until(() => switchTrace.router.safeForUpdate());
  site.operation = 'bfcache';
  const gate = site.barrier(r => r.pathname === site.prefix + B.worlds);
  try {
    await p.evaluate(() => {
      switchTrace.outcome = null;
      switchTrace.test.checkForUpdate().then(result => { switchTrace.outcome = result; });
    });
    await wait(() => origin.requests.findLast(r => r.pathname === site.prefix + B.worlds && !r.endedAt),
      'BFCache verification barrier', 4000);
    await p.command('Page.navigate', { url: base + 'version.json' });
    await p.until(() => location.pathname.endsWith('/version.json'));
  } finally { gate.release(); }
  await p.evaluate(() => history.back());
  await p.until(() => window.switchTrace?.restored && !!switchTrace.outcome);
  assert.deepEqual(await p.evaluate(async () => [switchTrace.outcome, await switchTrace.test.activateReadyBuild(),
    __SG_RELEASE__.buildId]), ['offline', false, A.buildId]);

  // Start a separate legal F21 journal for live input and competing writers.
  await p.evaluate(raw => localStorage.setItem('sgstory.worlds.v1', raw), story('quick'));
  const fight = async (page, pin) => {
    await page.command('Page.navigate', { url: base + pin.worlds });
    await visible(page, '[data-control=end-turn]');
    assert.equal(await page.evaluate(() => __SG_RELEASE__.buildId), pin.buildId);
  };
  await fight(p, A);
  await host(p);
  await safetyClient(p, A, B);
  const touch = (type, touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
  await blocked(site, p, 'combat', async () => {}, async () => {});
  await blocked(site, p, 'drag', async () => {
    const { x, y } = await p.evaluate(() => {
      const r = document.querySelector('.battle-tray [data-card-id]').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    await touch('touchStart', [{ x, y }]);
    await touch('touchMove', [{ x, y: y - 95 }]);
    await visible(p, '[data-stage-aiming]');
  }, async () => {
    const aiming = await p.evaluate(() => !!document.querySelector('[data-stage-aiming]'));
    await touch('touchCancel', []);
    assert.ok(aiming, 'Verification stole the drag');
  });
  await blocked(site, p, 'enemy', async () => {
    await endTurn(p);
    await p.until(() => !!document.querySelector('.impact-fx > *'));
  }, async () => {});
  await p.until(() => document.body.innerText.includes('Turn 2') && !document.querySelector('.impact-fx > *'));
  await p.command('Page.navigate', { url: 'about:blank' });
  await p.until(() => location.href === 'about:blank');
  await fight(p, A);
  await host(p);
  await safetyClient(p, A, B);
  await blocked(site, p, 'saving', async () => {
    await holdAdmission(p);
    await endTurn(p);
    await pending(p);
  }, async () => { await unlock(p); await p.settled(); });
  await p.until(() => document.body.innerText.includes('Turn 3'));
  await p.command('Page.navigate', { url: 'about:blank' });
  await p.until(() => location.href === 'about:blank');
  await fight(p, A);
  site.operation = 'contention';
  const other = await p.newPage();
  await instrument(site, other, 'writer-B', { worker: false, locale: 'en' });
  await fight(other, B);
  await p.until(() => !document.querySelector('[data-control=end-turn]').disabled);
  return contend([p, other]);
}

async function supersede(site, p) {
  const baseline = site.A.buildId === BASELINE_B_BUILD_ID;
  if (!baseline) {
    // E5 records a superseding pin only after full verification.
    assert.equal(await check(site, p, site.A, site.B), 'ready');
    await close(p);
    await p.evaluate(() => switchTrace.controller.cancel());
  }
  site.operation = 'out-of-order';
  const gate = site.barrier(row => row.pathname === site.prefix + site.B.manifestUrl);
  const mark = site.origin.requests.length;
  try {
    await open(p);
    await click(p, action('check') + ',' + action('retry'), true);
    await wait(() => site.origin.requests.slice(mark).some(r => r.pathname === site.prefix + site.B.manifestUrl),
      'pending manifest', 4000);
    await click(p, action('cancel'));
    await state(p, 'offline');
    site.origin.switchTo('A');
    await click(p, action('retry'));
    if (!baseline) await consent(p, site.A);
    await state(p, 'invalid'); // old A cannot silently supersede an observed B
  } finally {
    gate.release();
    site.origin.switchTo('B');
  }
  assert.equal(await p.evaluate(() => switchTrace.client.ready), null);
  await close(p);
}
