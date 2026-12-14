import assert from 'node:assert/strict';
import * as api from '../../src/engine/arc-run.js';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { G1c, G2c } from '../../src/engine/cup-version.js';
import { towerEnvelopeFor } from '../../src/ui/story-envelope.js';
import { campaignCase } from './arc-campaigns.js';
import { E5_BYTE_FIXTURES, fixtureUtf8 } from './e5-bytes.js';
import { key, keyV2, prefix, project, rootOf, storyBytes, storySnapshot, unpack } from './arc-journeys.mjs';

export const replay = bytes => project(api, bytes);
export const deployKey = 'f21-2/kiln:2:6:0/dwarven-vein-dig/2';

export function locked(name) {
  const raw = fixtureUtf8('arc' + name + '.raw');
  const root = JSON.parse(JSON.parse(raw).snapshot);
  const modern = root.schema === 'worlds/10';
  const disk = { [key]: modern ? null : raw, [keyV2]: modern ? raw : null };
  if (root.base) disk[key] = fixtureUtf8('arc9-returned.raw');
  for (const part of E5_BYTE_FIXTURES) {
    if (part.key && [root.head, root.base].some(hash => hash && part.key.endsWith('.' + hash)))
      disk[part.key] = fixtureUtf8(part.name);
  }
  return storyBytes(disk);
}

// Replay the exact same 111 decisions through both journal writers.
export function deployment(modern) {
  const { init, commands } = campaignCase('dig-choice', { job: 'warrior' });
  const journal = makeArcJournal(api), disk = { [key]: null, [keyV2]: null };
  let live = journal.begin(init, modern ? { rules: 'arc/2', startCup: G2c } : undefined);
  for (const command of commands) {
    live = journal.append(live.verified, modern && command.verbId === 'embark' ?
      { ...command, cupGameId: G2c } : command);
    for (const page of live.pages) disk[page.key] = page.bytes;
  }
  disk[modern ? keyV2 : key] = towerEnvelopeFor(live.snapshot);
  assert.equal(live.state.revision, 111);
  assert.deepEqual(live.state.meta.pending, { kind: 'deploy', key: deployKey });
  return storyBytes(disk);
}

export function successor(before, after) {
  const command = unpack(after).at(-1).command;
  const journal = makeArcJournal(api), disk = storySnapshot(before);
  const prior = journal.restore(JSON.parse(before.root).snapshot, id => disk[id]);
  assert.equal(command.revision, prior.state.revision);
  const next = journal.append(prior.verified, command);
  assert.equal(after.root, towerEnvelopeFor(next.snapshot));
  const { state, view } = replay(after);
  assert.deepEqual(state, next.state);
  return { command, state, view, receipts: next.receipts };
}

export function cupPath(modern) {
  const done = locked(modern ? '10-done' : '9-done');
  const path = new Map();
  for (let i = 31; i <= rootOf(done).revision; i++) {
    path.set(i, storyBytes(storySnapshot(prefix(api, done, i))));
  }
  const checkpoints = modern ? ['r32', 'event', 'open', 'locked', 'claim', 'done'] :
    ['doors', 'event', 'open', 'mid', 'claim', 'done'];
  for (const stage of checkpoints) {
    const bytes = locked((modern ? '10-' : '9-') + stage);
    assert.deepEqual(path.get(rootOf(bytes).revision), bytes);
  }
  const open = replay(path.get(35)).state;
  assert.equal(api.arcTower(open).activeLeg.scene.gameId, modern ? G2c : G1c);
  const { state, receipts } = successor(path.get(rootOf(done).revision - 1), done);
  assert.equal(state.actor.activeLeg.earnedLeft - open.actor.activeLeg.earnedLeft, 12);
  assert.equal(state.meta.toleranceXP, modern ? 2 : undefined);
  if (modern) assert.deepEqual(receipts, JSON.parse(fixtureUtf8('arc10-done.receipts')));
  return path;
}
