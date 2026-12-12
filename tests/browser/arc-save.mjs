import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as api from '../../src/engine/arc-run.js';
import { sealTowerLedgerPages, serializeWorldsV7Session } from '../../src/engine/tower-serialize.js';
import { towerMinigameEntry } from '../../src/engine/tower-run.js';
import { resolveTravelerVerb, travelerTowerView } from '../../src/engine/traveler-run.js';
import { sealTravelerLedgerPages, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { dispatchCustom } from '../../src/engine/custom-run.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { createArcStore } from '../../src/ui/arc-storage.js';
import { towerEnvelopeFor, towerPageKey } from '../../src/ui/tower-storage.js';
import { CUSTOM_SAVE_KEY, customCodec } from '../../src/ui/custom-storage.js';
import { TAVERN_KEY, tavernCodec } from '../../src/ui/tavern-storage.js';
import { click, context, control, navigate, ready, report, selected } from '../fixtures/arc-journeys.mjs';
import { races } from '../fixtures/arc-races.mjs';
import { speed } from '../fixtures/arc-speed.mjs';
import { memorySlot, oldAction, switchCommand, step } from '../fixtures/traveler-policy.js';
import { start, select, embark, recall, stamp, verb } from '../fixtures/tower-policy.js';
import { readyForAct3 } from '../fixtures/tower-act3-policy.js';
import { crownDoor, recallCommand } from '../fixtures/forge-overheat.js';
import { mouthDoor } from '../fixtures/kiln-cup-duel.js';
import { bellyDoor } from '../fixtures/dwarven-vein-dig.js';
import { start as sandbox } from '../fixtures/sandbox-policy.js';
import { table } from '../fixtures/tavern.js';
import { integrated } from './arc-story.mjs';

async function compatibility(h) {
  const ctx = await context(h, 'compatibility');
  const results = [];
  const p = await ctx.page();
  const fixture = path => new URL('../fixtures/' + path, import.meta.url);
  const file = path => readFileSync(fixture(path), 'utf8');
  const record = (root, pages = []) => {
    const disk = memorySlot(root);
    pages.forEach((page, i) => disk.values.set(towerPageKey(JSON.parse(page).campaignId, i), page));
    return disk;
  };
  async function check(name, disk, choose) {
    const before = disk.raw;
    const store = createArcStore(disk.storage, api);
    const initial = store.inspect(before);
    assert.equal(initial.kind, 'legacy', name);
    const slot = await disk.open();
    assert.deepEqual(slot.run.state, initial.state);
    const state = slot.project();
    const command = choose ? choose(state) : state.schema === 'worlds/8' ? switchCommand(state) : oldAction(slot.run.state);
    const next = slot.dispatch(command);
    assert.deepEqual(disk.writes, []);
    assert.equal(await slot.commit(next), 'saved', name);
    assert.notEqual(disk.raw, before);
    disk.writes.length = 0;
    assert.deepEqual((await disk.open()).run.state, slot.run.state);
    assert.deepEqual(store.inspect(disk.raw).state, slot.run.state);
    assert.deepEqual(disk.writes, []);
    results.push(name);
  }
  try {
    for (let v = 1; v <= 6; v++) {
      const dir = 'worlds-v' + v + '/';
      for (const name of readdirSync(fixture(dir)).filter(n => n.endsWith('.json'))) {
        const bytes = file(dir + name);
        const bundle = name === 'ledger-bundle.json' ? JSON.parse(bytes) : null;
        await check(dir + name, record(bundle?.root ?? towerEnvelopeFor(bytes.trimEnd()), bundle?.pages));
      }
    }
    assert.equal(results.length, 38);
    const tower = s => {
      const { state, sealedPages: pages } = sealTowerLedgerPages(s);
      const bytes = pages.map(page => JSON.stringify(page));
      return record(towerEnvelopeFor(serializeWorldsV7Session(state, { readPage: (_, i) => bytes[i] })), bytes);
    };
    await check('v7-active', tower(select(embark(start()))));
    const carry = tower(start());
    await check('v7-camp', carry);
    assert.ok([...carry.values.keys()].some(k => k.includes('.carry8.')));
    await check('v8-carry', carry);
    const open = recall(embark(readyForAct3(32, 'warrior'), 'act3:f27', {}, 'commission'));
    await check('open-commission', tower(open), s => stamp(s, verb('embark', 'act3:f27', { routeKind: 'commission', loadout: {} })));
    for (const [name, door, move] of [['forge', crownDoor().door, ['mg-coal']],
      ['cup', mouthDoor().door, ['mg-drink', 'keeper']], ['dig', bellyDoor().door, ['mg-place', '0', { cell: 8, rot: 0 }]]]) {
      const game = step(door, resolveTravelerVerb(door, 'mg-start', towerMinigameEntry(travelerTowerView(door))).command);
      const playing = step(game, resolveTravelerVerb(game, ...move).command);
      assert.equal(playing.activeLeg.scene.kind, 'minigame');
      const { state, pages } = sealTravelerLedgerPages(playing);
      const bytes = pages.map(page => JSON.stringify(page));
      const raw = towerEnvelopeFor(serializeTraveler(state, { readPage: (_, i) => bytes[i] }));
      await check('v8-' + name, record(raw, bytes), s => stamp(s, recallCommand(s)));
    }
    for (const [id, { mid }] of Object.entries(JSON.parse(file('goldens/dwarven-dig-v1.json')).story)) {
      await check('old-dig-' + id, record(towerEnvelopeFor(mid.raw), mid.pages), s => stamp(s, recallCommand(s)));
    }
    const story = await h.build('f29');
    await p.evaluate(() => localStorage.clear());
    await h.install(p, story);
    const original = await h.read(p);
    await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `window.changes = [];
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(k,v) { changes.push(k); return set.call(this,k,v); };` });
    const custom = [sandbox(), sandbox(0, { schema: 'custom/4', rules: 'sandbox-job-mix/1', jobCatalog: 'traveler-jobs/1', loot: { jobIds: ['rogue', 'warrior'], includeLocal: false } })];
    assert.deepEqual(custom.map(s => s.schema), ['custom/3', 'custom/4']);
    for (const [id, path, codec, state, input, next] of [
      ...custom.map(s => [CUSTOM_SAVE_KEY, 'custom.html', customCodec, s, 'node-1-0', dispatchCustom(s, ['node', 1, 0])]),
      [TAVERN_KEY, 'tavern.html', tavernCodec, tavernRules.open(null, table()), 'mg-peek',
        tavernRules.advance(tavernRules.open(null, table()), ['mg-peek'])],
    ]) {
      await navigate(p, 'assets/icon.svg');
      await p.evaluate((k, v) => localStorage.setItem(k, v), id, codec.encode(state));
      await navigate(p, path);
      if (id === TAVERN_KEY) {
        await ready(p, control('tavern-resume'));
        await click(p, control('tavern-resume'));
      }
      await ready(p, control(input));
      const load = async () => codec.decode(await p.evaluate(k => localStorage.getItem(k), id)).run.state;
      assert.deepEqual(await load(), state);
      assert.deepEqual(await p.evaluate(() => changes), []);
      await click(p, control(input));
      await p.until(k => changes.includes(k), id);
      assert.deepEqual(await load(), next);
      assert.deepEqual(await h.read(p), original);
      assert.deepEqual(await p.evaluate(() => [...new Set(changes)]), [id]);
      results.push(state.schema);
    }
    await report(h, 'compatibility', results);
  } finally { await ctx.close(); }
}

await integrated(async h => {
  if (selected(h, 12)) await compatibility(h);
  const cases = await races(h);
  const result = await speed(h);
  console.log(cases.length, 'races', result.summary ?? result);
});
