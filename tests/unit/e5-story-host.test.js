import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { G1c, G2c } from '../../src/engine/cup-version.js';
import { currentTowerNode } from '../../src/engine/tower-run.js';
import { arc } from '../../src/ui/arc-link.js';
import { mountStoryTable } from '../../src/ui/story-table.js';
import { storyRunPackages } from '../../src/ui/table-packages.js';
import { towerEnvelopeFor, WORLDS_SAVE_KEY, WORLDS_SAVE_KEY_V2 } from '../../src/ui/story-envelope.js';
import { locked, replay, successor } from '../fixtures/e5-story.mjs';

test('Story has one authorized lazy cinema path and no static media edges', async () => {
  for (const name of ['worlds-app', 'story-table', 'tower-view']) {
    const source = await readFile(new URL('../../src/ui/' + name + '.js', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /['"][^'"]*\/(?:table-cinema|pantheon-(?:art|fx|audio))\.js['"]/);
    if (name === 'story-table') assert.match(source, /\(\) => loadStory\('table'\)/);
  }
});

function frame(state) {
  const tower = arc.api.arcTower(state), { scene, legId } = tower.activeLeg;
  const sourceNodeId = currentTowerNode(tower)?.id;
  return { view: scene.view, gameId: scene.gameId, campaignId: state.campaignId,
    revision: state.revision, sourceNodeId, sceneId: JSON.stringify([legId, sourceNodeId, scene.gameId]) };
}

function presentation(t, state, unavailable = false) {
  const root = Object.assign(new EventTarget(), { ownerDocument: new EventTarget(), querySelector: () => null });
  const live = { campaignId: state.campaignId, revision: state.revision, routeCommitted: true };
  const events = [];
  const table = mountStoryTable({ root, audio: { enabled: true }, current: () => live,
    life: { activity() {}, getState: () => ({ state: 'active', reduced: true }) },
    loadCinema: async () => {
      events.push('load');
      if (unavailable) throw Error('offline');
      return {
        playCinema({ action, after, onFinish }) { events.push({ action, after }); onFinish(); },
        mountCinemaArt() { events.push('paint'); },
      };
    } });
  t.after(table.dispose);
  return { table, events, live };
}

test('only a saved Story revision publishes the captured command, once', async t => {
  const before = locked('10-open'), after = locked('10-locked');
  const state = replay(before).state, result = successor(before, after);
  const { table, events, live } = presentation(t, state);
  const capture = () => table.capture(frame(state), result.command);
  assert.equal(await table.publish(capture(), { status: 'failed' }), false);
  const stale = capture();
  assert.equal(await table.publish(stale, { status: 'saved', state: { ...result.state, revision: 1 } }), false);
  const pending = capture();
  assert.deepEqual(events, []);
  live.revision = result.state.revision;
  assert.equal(live.revision, 36);
  const publish = () => table.publish(pending, { status: 'saved', ...result }, frame(result.state));
  assert.equal(await publish(), true);
  assert.equal(await publish(), false);
  assert.deepEqual(events, ['load', { action: ['mg-cup-lock'], after: frame(result.state).view }, 'paint']);
});

test('terminal claim uses the unique source audit across the automatic return to map', async t => {
  const before = locked('10-claim'), state = replay(before).state;
  const result = successor(before, locked('10-done'));
  const { table, live, events } = presentation(t, state);
  const pending = table.capture(frame(state), result.command);
  live.revision = result.state.revision;
  assert.equal(await table.publish(pending, { ...result, status: 'saved' }), true);
  assert.deepEqual(events[1].action, ['mg-claim', 'gold']);
  assert.deepEqual(events[1].after, result.receipts.find(r => r.kind === 'minigame').data);
  const screen = arc.presentArc({ api: arc.api, state: result.state, locale: 'en' });
  assert.match(screen.html, /data-story-table-result/);
  assert.match(screen.html, /XP 0 → 2/);
  assert.doesNotMatch(screen.html, /pantheon-again/);
});

test('no cinema before route commit, unauthorized versions never load, offline fallback stays playable', async t => {
  const state = replay(locked('10-open')).state;
  const { table, live, events } = presentation(t, state, true);
  live.routeCommitted = false;
  assert.equal(await table.restore(frame(state)), false);
  live.routeCommitted = true;
  for (const gameId of [G1c, 'forge-overheat/1', 'dwarven-vein-dig/1', 'dwarven-vein-dig/2']) {
    assert.equal(await table.restore({ ...frame(state), gameId }), false);
    assert.deepEqual(table.options(gameId), { kind: 'story', cinema: null });
  }
  assert.deepEqual(events, []);
  await table.restore(frame(state));
  assert.deepEqual(events, ['load']);
  const story = { table: table.options(G2c) };
  const screen = arc.presentArc({ api: arc.api, state, story, locale: 'en' });
  assert.doesNotMatch(screen.html, /data-cinema/);
  assert.match(screen.html, /pantheon-lock/);
  assert.match(screen.html, /hamlet-recall/);
});

test('protected admissions refuse explicit replacement even with an intact retained root', async () => {
  const init = JSON.parse(JSON.parse(locked('10-quick').root).snapshot).init;
  const future = towerEnvelopeFor(JSON.stringify({ schema: 'worlds/11' }));
  for (const v2 of [future, '', locked('10-bridge').root, locked('10-open').root]) {
    const roots = { v1: locked('9-returned').root, v2 };
    const writes = [];
    const storage = { getItem: key => key === WORLDS_SAVE_KEY ? roots.v1 : key === WORLDS_SAVE_KEY_V2 ? v2 : null,
      setItem: key => writes.push(key) };
    const store = arc.createArcStore(storage, arc.api, {
      exclusiveDual: run => run({}, { putV1() {}, putV2() {} }),
    });
    assert.equal(store.inspect(roots).blockReplace, true);
    const session = await store.open({ v1: { raw: roots.v1, generation: null }, v2: { raw: v2, generation: null } });
    assert.equal((await session.start(init, { replace: true, rules: 'arc/2', startCup: G2c })).status, 'recovery');
    assert.deepEqual(writes, []);
    store.invalidate();
  }
});

test('minimum Story packages follow bound cup, dig generations and active/claim tables', () => {
  const modern = { schema: 'worlds/10', rules: 'arc/2' };
  for (const [cupGameId, cup] of [[G1c, 'table-cup-v1'], [G2c, 'table-kiln-cup-duel']]) {
    assert.deepEqual(storyRunPackages({ ...modern, cupGameId, floor: 21, activeGameId: cupGameId }), [cup]);
  }
  assert.deepEqual(storyRunPackages({ schema: 'worlds/9', rules: 'arc/1', floor: 21 }), ['table-cup-v1']);
  assert.deepEqual(storyRunPackages({ ...modern, floor: 22 }), ['table-dwarven-vein-dig']);
  assert.deepEqual(storyRunPackages({ ...modern, floor: 22, activeGameId: 'dwarven-vein-dig/1' }), ['table-dig-v1']);
  assert.deepEqual(storyRunPackages({ ...modern, floor: 23 }), ['table-forge-overheat']);
  assert.deepEqual(storyRunPackages({ ...modern, floor: 24 }), []);
});
