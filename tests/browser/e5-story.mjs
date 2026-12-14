import assert from 'node:assert/strict';
import { holdAdmission } from './r3-races.mjs';
import { G1c, G2c } from '../../src/engine/cup-version.js';
import { action, click, control, empty, end, installStory, key, keyV2, navigate, readStory,
  ready, rootOf, storyBytes, storySnapshot, storyWitness, unpack, verifyStoryWrite, visible } from '../fixtures/arc-journeys.mjs';
import { dualRootRaces, storyRaceCases } from '../fixtures/arc-races.mjs';
import { cupPath, deployment, deployKey, locked, replay, successor } from '../fixtures/e5-story.mjs';

const camp = control('camp-portal');
const start = action('job-warrior');
const choice = id => '[data-arc-choice-key="' + id + '"]';
const door = node => choice('select-node/' + node + '/-');
const recovery = '[data-portal-camp="recovery"]';

async function tap(p, selector) {
  await ready(p, selector);
  await click(p, selector);
  await p.settled();
}

async function session(h, p, base, evidence) {
  p.base = base;
  const log = await h.monitor(p);
  let before, since;
  async function unchanged() {
    assert.deepEqual(storySnapshot(await readStory(p)), storySnapshot(before));
    log.isolated([], since);
  }
  async function open(bytes, selector) {
    await navigate(p, 'assets/icon.svg');
    await p.evaluate((one, two) => {
      for (const k of Object.keys(localStorage))
        if ([one, two].some(root => k === root || k.startsWith(root + '.'))) localStorage.removeItem(k);
      localStorage.setItem('sgstory.endTurnGuard.v1', '0');
    }, key, keyV2);
    await installStory(p, bytes);
    before = bytes;
    since = log.writes.length;
    await navigate(p);
    if (bytes.v2 != null) {
      await ready(p, [selector, start, recovery, end, camp].join(','));
      assert.ok(await visible(p, selector), 'W3 must admit v2 into ' + selector);
    } else await ready(p, selector);
    await unchanged();
  }
  async function reload(selector) {
    await p.evaluate(() => { window.leaving = true; });
    await p.command('Page.reload');
    await p.until(() => !window.leaving && document.readyState === 'complete');
    await ready(p, selector);
    await unchanged();
  }
  async function restore(selector, retained) {
    await p.evaluate(() => {
      const original = document.querySelector('.bands').firstElementChild;
      addEventListener('pageshow', e => {
        window.restored = e.persisted;
        window.prior = original;
      }, { once: true });
    });
    await navigate(p, 'tavern.html');
    if (retained) {
      // Simulate the independently reopened legacy writer while the E5
      // document is parked. READ separately races both actual coordinators.
      await unchanged();
      await p.evaluate((k, raw) => localStorage.setItem(k, raw), key, retained);
      const changed = storyWitness({ ...storySnapshot(before), [key]: retained });
      assert.deepEqual(await readStory(p), changed);
      log.isolated([key], since);
      assert.equal(log.count(key, since), 1);
      evidence.push({ independent: log.writes.slice(since) });
      before = changed;
      since = log.writes.length;
    }
    await p.evaluate(() => history.back());
    await p.until(() => window.restored === true && !window.prior.isConnected);
    await ready(p, selector);
    await unchanged();
  }
  async function commit(selector, expected) {
    await tap(p, selector);
    await p.until((one, two, old) => (localStorage.getItem(two) ?? localStorage.getItem(one)) !== old,
      key, keyV2, before.root);
    await p.settled();
    const after = await readStory(p);
    const proof = verifyStoryWrite(before, after, log.writes.slice(since));
    log.isolated([proof.after.activeKey, ...proof.after.arc9, ...proof.after.bases, ...proof.after.pages], since);
    evidence.push({ selector, before: proof.before.sha256, after: proof.after.sha256, writes: proof.writes });
    if (expected) assert.deepEqual(storySnapshot(after), storySnapshot(expected));
    const result = before.root ? successor(before, after) : replay(after);
    before = after;
    since = log.writes.length;
    return { ...result, root: rootOf(after) };
  }
  return { p, open, reload, restore, unchanged, commit, log, offset: () => since };
}

async function entry(s, classic) {
  await s.open(empty, start);
  const { p } = s;
  assert.equal(await visible(p, action('cup-classic')), false);
  assert.equal(await p.evaluate(() => !!document.querySelector('main[data-panel-key=entry]')), true);
  if (classic) {
    await tap(p, action('advanced'));
    await ready(p, action('cup-pantheon') + '[aria-pressed=true]');
    await tap(p, action('cup-classic'));
    await ready(p, action('cup-classic') + '[aria-pressed=true]');
  }
  await s.unchanged();
}

async function quick(s, game) {
  await entry(s, game === G1c);
  const { root, state } = await s.commit(start);
  assert.equal(root.schema, 'worlds/10', 'W3 quick start must publish v2');
  assert.deepEqual([root.revision, root.base, root.init.start, root.startCup, state.meta.cupGameId,
    state.meta.toleranceXP], [0, null, 'quick', game, game, 0]);
  await s.reload(end);
  assert.equal((await s.commit(end)).command.type, 'END_TURN');
}

async function depart(s, floor, game) {
  await tap(s.p, camp);
  await tap(s.p, '[data-hamlet-destination=chronicle][data-destination="tower:' + floor + '"]');
  await tap(s.p, control('hamlet-review'));
  if (game === G1c) {
    assert.ok(await visible(s.p, 'details:has([data-arc-action=cup-classic]) > summary'),
      'W3 must expose the embark cup selector');
    await tap(s.p, 'details:has([data-arc-action=cup-classic]) > summary');
    await tap(s.p, action('cup-classic'));
  }
  await s.unchanged();
  const result = await s.commit(control('hamlet-depart'));
  const { root, command, state } = result;
  assert.equal(root.schema, 'worlds/10', 'W3 eligible embark must cut over');
  assert.deepEqual([command.verbId, command.confirmed, command.entityId, command.cupGameId,
    state.meta.cupGameId], ['embark', true, 'tower:' + floor, game, game]);
  return result;
}

async function bridge(s, bytes, game) {
  await s.open(bytes, camp);
  const { root } = await depart(s, 21, game);
  assert.ok(root.base);
  assert.equal(root.startCup, null);
  assert.equal(root.tail.length, 1);
  assert.equal(root.revision, rootOf(bytes).revision + 1);
  await s.reload(action('journey'));
}

async function recall(s) {
  await tap(s.p, action('journey'));
  await tap(s.p, action('recall'));
  await s.unchanged();
  const result = await s.commit(action('confirm-recall'));
  assert.equal(result.command.type, 'RETURN');
  assert.equal(result.view.scene, 'camp');
  await s.reload(camp);
  return result.state;
}

async function boundary(s, path) {
  const cmd = unpack(path.get(32)).at(-1).command;
  await s.open(path.get(31), end);
  await s.restore(end);
  await tap(s.p, '.hand [data-card-id="' + cmd.cardInstanceId + '"]');
  await s.commit('[data-target-id="' + cmd.targetId + '"]', path.get(32));
  await s.reload(choice('draft/-/-'));
  // A direct decline may omit the policy's optional confirmation.
  const { command, view } = await s.commit(choice('draft/-/-'));
  assert.deepEqual([command.verbId, command.selection], ['draft', null]);
  assert.deepEqual(view, replay(path.get(33)).view);
}

async function cup(s, path, modern) {
  const enter = door('kiln:3:6:1');
  await s.open(path.get(33), enter);
  await s.commit(enter, path.get(34));
  await s.commit(choice('mg-start/kiln-cup-duel%2F' + (modern ? 2 : 1) + '/-'), path.get(35));
  const first = control(modern ? 'pantheon-lock' : 'cup-serve');
  await s.reload(first);
  for (const [revision, bytes] of path) {
    if (revision <= 35) continue;
    const { verbId, entityId } = unpack(bytes).at(-1).command;
    if (verbId === 'mg-cup-take') {
      await tap(s.p, '[data-cup-slot="' + entityId + '"]');
      await s.unchanged();
    }
    const id = { 'mg-cup-lock': 'pantheon-lock', 'mg-cup-take': 'pantheon-confirm',
      'mg-drink': entityId === 'keeper' ? 'cup-serve' : 'cup-drink',
      'mg-claim': modern ? 'pantheon-gold' : 'cup-gold' }[verbId];
    if (verbId === 'mg-claim') await s.reload(control(id));
    const { state } = await s.commit(control(id), bytes);
    assert.equal(state.meta.toleranceXP, modern ? (verbId === 'mg-claim' ? 2 : 0) : undefined);
    if (revision === 36) await s.reload(modern ? '[data-cup-slot="0"]' : first);
  }
  await s.reload(action('journey'));
  const returned = await recall(s);
  assert.equal(returned.meta.toleranceXP, modern ? 2 : undefined);
  if (modern) {
    assert.equal(returned.meta.cupGameId, null);
    assert.equal((await depart(s, 21, G1c)).state.meta.toleranceXP, 2);
  }
}

// Queue two real claims behind the same slots transaction. The loser must
// show conflict, and the winner must match the signed reward exactly.
async function doubleClaim(h, browser, s, modern, evidence) {
  const name = modern ? '10-' : '9-', claim = locked(name + 'claim');
  const button = control(modern ? 'pantheon-gold' : 'cup-gold');
  await s.open(claim, button);
  const peer = await browser.newPage();
  try {
    await h.configure(peer, s.p.sample);
    const other = await h.monitor(peer);
    peer.base = s.p.base;
    await navigate(peer);
    await ready(peer, button);
    await holdAdmission(s.p);
    const pages = [s.p, peer];
    try {
      for (const page of pages) {
        await click(page, button);
        await page.until(() => !!document.querySelector('#game[data-save-pending]'));
      }
      await s.unchanged();
      other.isolated([]);
    } finally { await s.p.evaluate(() => { window.releaseAdmission = true; }); }
    await Promise.all(pages.map(p => p.settled()));
    const done = locked(name + 'done');
    for (const page of pages) assert.deepEqual(await readStory(page), done);
    const target = modern ? keyV2 : key;
    s.log.isolated([target], s.offset());
    other.isolated([target]);
    const proof = verifyStoryWrite(claim, done, [...s.log.writes.slice(s.offset()), ...other.writes]);
    evidence.push(proof);
    const loser = other.count(target) ? s.p : peer;
    await ready(loser, '.save-conflict[open]');
    assert.deepEqual(peer.errors, []);
  } finally { await peer.closePage(); }
}

async function deploy(s, bytes, pick, cancel) {
  const select = '[data-deployment-pick="' + (pick ?? 'block') + '"]';
  const fight = door('kiln:2:7:0');
  await s.open(bytes, select);
  await s.reload(select);
  if (pick) {
    const { command, state, receipts } = await s.commit(select);
    assert.deepEqual(command, { type: 'ARC', op: 'deploy', pick, revision: 111, campaignId: state.campaignId });
    assert.deepEqual(state.meta.deployment, { key: deployKey, pick });
    assert.equal(receipts.filter(r => r.kind === 'deploy').length, 1);
    await s.reload('[data-deployment-badge][data-deployment-pick="' + pick + '"]');
  }
  if (cancel) {
    const state = await recall(s);
    assert.equal(state.meta.deployment, null);
    assert.equal(state.meta.spent.includes(deployKey), !!pick);
    await depart(s, 22, G2c);
    assert.equal(await visible(s.p, '[data-deployment-choice],[data-deployment-badge]'), false);
  }
  await s.p.evaluate(() => {
    window.triggers = [];
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        const trigger = node.matches('[data-deployment-triggered]') ? node : node.querySelector('[data-deployment-triggered]');
        if (trigger) window.triggers.push([trigger.dataset.deploymentKey, trigger.dataset.deploymentPick]);
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  const { state, receipts } = await s.commit(fight);
  if (bytes.v2 && !cancel) await s.p.until(() => window.triggers.length > 0);
  if (bytes.v2) assert.deepEqual(await s.p.evaluate(() => window.triggers), cancel ? [] : [[deployKey, pick]]);
  const scene = state.actor.activeLeg.scene;
  assert.equal(state.meta.deployment, null);
  assert.deepEqual(receipts.filter(r => r.kind === 'deployed'), cancel ? [] :
    [{ source: 'story', kind: 'deployed', data: { key: deployKey, nodeId: 'kiln:2:7:0' } }]);
  const block = !cancel && pick === 'block' ? 6 : 0, bonus = !cancel && pick === 'energy' ? 1 : 0;
  assert.deepEqual([scene.origin.opening.block, scene.origin.opening.energy, scene.combat.player.block,
    scene.combat.player.energy], [block, bonus, block, 3 + bonus]);
  await s.reload(end);
  assert.equal(await visible(s.p, '[data-deployment-triggered]'), false);
  const next = await s.commit(end);
  assert.equal(next.command.type, 'END_TURN');
  assert.equal(next.state.actor.activeLeg.scene.combat.player.energy, 3);
  assert.equal(next.receipts.some(r => r.kind === 'deployed'), false);
}

export async function run(h, { root, prefix }) {
  const server = root ? await h.releaseOrigin({ root }) : await h.portalOrigin({ cacheControl: 'public, max-age=60' });
  const base = new URL(prefix, server.url).href;
  const failures = [], cases = storyRaceCases();
  let browser, source, count = 0;
  try {
    browser = await h.openChromium(h.binary, { url: server.url });
    const paths = [cupPath(false), cupPath(true)], digs = [deployment(false), deployment(true)];
    async function check(name, fn) {
      const p = await browser.newPage(), evidence = [];
      const id = prefix + 'story/' + name;
      count++;
      let error;
      try {
        await h.configure(p, { width: 390, height: 844, locale: prefix === '/' ? 'en' : 'zh-CN', mode: 'reduced' });
        await fn(p, evidence);
        assert.deepEqual(p.errors, []);
      } catch (e) {
        error = e.stack;
        failures.push(id + ': ' + e.message.slice(0, 180));
      } finally {
        await h.log({ id, passed: !error, error, evidence });
        await p.closePage();
      }
    }
    // READ imports the source modules directly. Compiled hosts below always
    // run on the requested release origin, including the two-page races.
    await check('storage', async (p, evidence) => {
      if (root) source = await h.portalOrigin();
      const rows = await dualRootRaces(p, new URL(prefix, (source ?? server).url).href);
      assert.deepEqual(rows.map(r => r.name), cases.map(c => c.name));
      evidence.push(...rows);
    });
    const live = (name, fn) => check(name, async (p, evidence) => fn(await session(h, p, base, evidence)));
    await live('entry', s => entry(s, true));
    await live('entry-default', s => entry(s, false));
    await live('9/quick-resume', async s => {
      await s.open(locked('9-quick'), end);
      await s.reload(end);
      const { command, root } = await s.commit(end);
      assert.deepEqual([command.type, root.schema, root.revision], ['END_TURN', 'worlds/9', 1]);
    });
    await live('bridge-seal', async s => {
      const { before, retained } = cases.find(c => c.name === 'independent');
      const bytes = storyBytes(before);
      assert.equal(rootOf(bytes).tail.length, 31);
      await s.open(bytes, end);
      await s.restore(end, retained);
      const { root } = await s.commit(end);
      assert.deepEqual([root.base, root.count, root.tail.length], [rootOf(bytes).base, 1, 0]);
      await s.reload(end);
      assert.equal((await s.commit(end)).root.tail.length, 1);
    });
    for (const modern of [false, true]) {
      const name = modern ? '10/' : '9/', i = Number(modern);
      await check(name + 'double-claim', async (p, evidence) =>
        doubleClaim(h, browser, await session(h, p, base, evidence), modern, evidence));
      await live(name + 'seal', s => boundary(s, paths[i]));
      await live(name + 'cup', s => cup(s, paths[i], modern));
      for (const pick of ['block', 'energy']) await live(name + pick, s => deploy(s, digs[i], pick, false));
    }
    for (const pick of [null, 'block', 'energy'])
      await live('void-' + pick, s => deploy(s, digs[1], pick, true));
    for (const game of [G2c, G1c]) {
      await live('quick-' + game, s => quick(s, game));
      await live('bridge-' + game, s => bridge(s, locked('9-returned'), game));
    }
    await live('bridge-pages', s => bridge(s, storyBytes(cases.find(c => c.name === 'cutover-first').before), G2c));
    for (const c of cases.filter(c => ['corrupt', 'future'].includes(c.name))) await live(c.name, async s => {
      await s.open(storyWitness(c.before), recovery);
      await s.reload(recovery);
      const details = control('camp-recovery') + ':enabled';
      if (await visible(s.p, details)) await tap(s.p, details);
      assert.equal(await visible(s.p, '[data-control^="replace-"]:enabled,' + start), false);
      await s.unchanged();
    });
    assert.equal(count, 25);
    assert.equal(failures.length, 0, failures.join('\n'));
    return { run: count, expected: 25, chrome: browser.version };
  } finally {
    await browser?.close();
    await source?.close();
    await server.close();
  }
}
