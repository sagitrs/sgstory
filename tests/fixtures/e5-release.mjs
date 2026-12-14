import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as api from '../../src/engine/arc-run.js';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { deserializeCustom, serializeCustom } from '../../src/engine/custom-serialize.js';
import { towerEnvelopeFor } from '../../src/ui/story-envelope.js';
import { TAVERN_KEY, tavernCodec } from '../../src/ui/tavern-storage.js';
import { BASELINE_B_BUILD_ID, BASELINE_B_MANIFEST_SHA256, verifyDualGenCompatibility } from '../../src/ui/release-client.js';
import { validateRelease, validateManifest } from '../../src/ui/release-schema.js';
import { key, keyV2, storySnapshot, storyWitness, unpack } from './arc-journeys.mjs';
import { storyRaceCases } from './arc-races.mjs';
import { locked, replay, successor } from './e5-story.mjs';
import { E5_BYTE_FIXTURES, FIXTURES_INDEX_SHA256, fixtureUtf8, customEnvelope } from './e5-bytes.js';

export const custom = 'sgstory.custom.v1', customV2 = 'sgstory.custom.v2';
export const cup = 'table-kiln-cup-duel', cinema = 'table-cup-cinema';
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const baseline = BASELINE_B_BUILD_ID;
export function races() {
  // The Camp UI includes the explicit empty loadout in the signed command.
  return storyRaceCases().slice(0, 2).map(({ name, before, command, init }) => {
    const journal = makeArcJournal(api);
    const prior = journal.restore(JSON.parse(before[key]).snapshot, id => before[id]);
    const intent = { ...command };
    delete intent.cupGameId;
    const legacy = name === 'legacy-first';
    const next = journal.append(prior.verified, { ...(legacy ? intent : command),
      selection: { ...intent.selection, loadout: init.loadout } });
    const expected = { ...before, [legacy ? key : keyV2]: towerEnvelopeFor(next.snapshot) };
    for (const page of next.pages) expected[page.key] = page.bytes;
    return { name, before, expected };
  });
}

// Seal the signed cup decisions on a real two-page legacy campaign, then
// alternate recalls and departures to stop one command before page three.
export function retained(version, atCamp = false) {
  assert.ok([5, 6].includes(version));
  const disk = storyRaceCases()[1].expected;
  const journal = makeArcJournal(api);
  let live = journal.restore(JSON.parse(disk[keyV2]).snapshot, id => disk[id]);
  function append(command) {
    live = journal.append(live.verified, command);
    for (const page of live.pages) disk[page.key] = page.bytes;
    disk[keyV2] = towerEnvelopeFor(live.snapshot);
  }
  for (const { command } of unpack(locked('10-done')))
    append({ ...command, revision: live.state.revision });
  const revision = atCamp ? 159 : 160;
  while (live.state.revision < revision) {
    const intent = live.state.actor.activeLeg ? { verbId: 'recall', entityId: null } :
      { verbId: 'embark', entityId: 'tower:21', selection: { routeKind: 'chronicle' }, cupGameId: 'kiln-cup-duel/2' };
    append(api.quoteArc(live.state, { type: 'VERB', ...intent }).command);
  }
  const bytes = storyWitness(disk);
  assert.deepEqual([bytes.arc9.length, bytes.bases.length, bytes.pages.length], [2, 1, 2]);
  const { state, view } = replay(bytes);
  assert.equal(state.meta.toleranceXP, 2);
  assert.equal(view.scene, atCamp ? 'camp' : 'map');
  assert.equal(JSON.parse(live.snapshot).tail.length, revision - 129);
  disk[custom] = customEnvelope(fixtureUtf8('custom3-open.snapshot'));
  disk[customV2] = customEnvelope(fixtureUtf8('custom' + version + '-new-open.snapshot'));
  return disk;
}

export function matrix() {
  const index = E5_BYTE_FIXTURES.map(({ base64, ...row }) => row);
  assert.equal(digest(JSON.stringify(index, null, 2) + '\n'), FIXTURES_INDEX_SHA256);
  const rows = [];
  for (const { name, key: part } of index) {
    const raw = fixtureUtf8(name);
    if (part || name.endsWith('.receipts')) continue;
    const names = [name];
    if (name.startsWith('arc')) {
      const bytes = locked(name.slice(3, -4));
      const { view } = replay(bytes);
      for (const ref of index.filter(r => r.key && storySnapshot(bytes)[r.key])) {
        assert.equal(storySnapshot(bytes)[ref.key], fixtureUtf8(ref.name));
        names.push(ref.name);
      }
      if (name === 'arc10-done.raw') {
        const { receipts } = successor(locked('10-claim'), bytes);
        assert.deepEqual(receipts, JSON.parse(fixtureUtf8('arc10-done.receipts')));
        names.push('arc10-done.receipts');
      }
      rows.push({ names, mode: 'worlds', disk: storySnapshot(bytes), scene: view.scene });
    } else if (name.startsWith('custom')) {
      const state = deserializeCustom(raw, { cache: false });
      assert.equal(serializeCustom(state), raw);
      const slot = /^custom[56]/.test(name) ? customV2 : custom;
      rows.push({ names, mode: 'custom', disk: { [slot]: customEnvelope(raw) } });
    } else {
      const envelope = JSON.stringify({ revision: 'a'.repeat(32), snapshot: raw });
      const state = tavernCodec.decode(envelope).run.state;
      assert.ok(state);
      rows.push({ names, mode: 'tavern', disk: { [TAVERN_KEY]: envelope }, active: state.active?.gameId });
    }
  }
  assert.equal(new Set(rows.flatMap(r => r.names)).size, 49);
  return rows;
}

export async function graph(root, id) {
  const version = await readFile(join(root, id ? 'r/' + id + '/version.json' : 'version.json'));
  const pin = validateRelease(version.toString(), id);
  const manifest = await readFile(join(root, pin.manifestUrl));
  assert.equal(digest(manifest), pin.manifestSha256);
  const graph = validateManifest(manifest.toString(), pin.buildId);
  const old = pin.buildId === baseline;
  if (old) assert.equal(pin.manifestSha256, BASELINE_B_MANIFEST_SHA256);
  assert.equal(Object.keys(graph.entries).length, old ? 15 : 18);
  const broken = structuredClone(graph);
  const worlds = broken.entries.worlds;
  const dependency = worlds.critical.find(id => id !== worlds.entry);
  assert.ok(dependency);
  worlds.critical = worlds.critical.filter(id => id !== dependency);
  assert.throws(() => validateManifest(broken, pin.buildId));
  if (old) {
    const capabilities = { worldsV1V2: true, customV1V2: true, replay: true, continuation: true };
    assert.equal(verifyDualGenCompatibility(pin, graph, { ...pin, capabilities }), false);
  }
  const hashes = new Map([[pin.manifestUrl, pin.manifestSha256], ['r/' + pin.buildId + '/version.json', digest(version)]]);
  for (const { url, sha256, bytes } of Object.values(graph.assets)) {
    const file = await readFile(join(root, url));
    assert.equal(file.length, bytes, url);
    assert.equal(digest(file), sha256, url);
    hashes.set(url, sha256);
  }
  assert.equal(digest(await readFile(join(root, 'r', pin.buildId, 'version.json'))), digest(version));
  return { ...pin, graph, hashes, path: mode => graph.assets[graph.entries[mode].entry].url };
}

// Issue only after this exact immutable reader has passed browser replay
// and continuation. Never derive reader capabilities from graph shape.
export function attest(pin, proof) {
  const { buildId, manifestSha256, graph } = pin;
  assert.equal(proof.buildId, buildId);
  assert.equal(proof.manifestSha256, manifestSha256);
  assert.deepEqual([...proof.names].sort(), E5_BYTE_FIXTURES.map(f => f.name).sort());
  assert.deepEqual(proof.advanced, ['worlds/10', 'custom/5', 'custom/6']);
  const evidence = { buildId, manifestSha256, capabilities: {
    worldsV1V2: true, customV1V2: true, replay: true, continuation: true,
  } };
  assert.equal(verifyDualGenCompatibility(pin, graph, evidence), true);
  for (const bad of [null, { ...evidence, buildId: baseline }, { ...evidence, revoked: true },
    { ...evidence, manifestSha256: '0'.repeat(64) }, { ...evidence, capabilities: {} }])
    assert.equal(verifyDualGenCompatibility(pin, graph, bad), false);
  return evidence;
}
