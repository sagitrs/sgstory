import assert from 'node:assert/strict';
import { createTraveler, dispatchTraveler, previewJobSwitch, resolveTravelerVerb, travelerTowerView } from '../../src/engine/traveler-run.js';
import { currentTowerEvent, towerReachable } from '../../src/engine/tower-run.js';
import { CLIMB_EVENTS } from '../../src/engine/world-climb-events.js';
import { currentRoom, resolveWorldVerb } from '../../src/engine/world-v3.js';
import { CIPHER_STRIP } from '../../src/worlds/era-rules.js';
import { WORLDS_SAVE_KEY, openCoordinatedWorldsTravelerSlot, worldsTravelerCodec } from '../../src/ui/traveler-storage.js';
import { policy as hamletPolicy, loadoutFor as hamletLoadout } from './hamlet-policy.js';
import { climbAction, fightAction } from './world-climb-policy.js';
import { eraAction } from './world-era-policy.js';
import { policy, stamp, verb } from './tower-policy.js';

export const start = (seed = 0, initialJobId = 'warrior') => createTraveler({ seed, initialJobId });
export const step = (s, command, record) => dispatchTraveler(s, stamp(s, command), record);
export const act = (s, ...args) => step(s, verb(...args));
export const swap = (s, jobId, record) => step(s, { type: 'SWITCH_JOB', jobId, confirmed: true }, record);
export const other = jobId => jobId === 'warrior' ? 'rogue' : 'warrior';
export const embark = (s, loadout = {}, id = 'tower:21', routeKind = 'chronicle') => act(s, 'embark', id, { loadout, routeKind });
export const scene = s => s.activeLeg?.scene.kind;
export const select = s => act(s, 'select-node', towerReachable(travelerTowerView(s))[0].id);
export const switchCommand = (s, jobId = other(s.equippedJobId)) => {
  const preview = previewJobSwitch(s, jobId);
  assert.ok(preview.allowed, preview.reasonKey);
  return { ...preview.command, confirmed: true };
};
export function until(s, stop, choose = () => null) {
  for (let i = 0; i < 2000; i++) {
    if (stop(s)) return s;
    assert.ok(s.activeLeg, 'expedition ended before checkpoint');
    s = step(s, choose(s) ?? policy(travelerTowerView(s)));
  }
  assert.fail('checkpoint did not terminate');
}

export function eventLearning(s) {
  const event = currentTowerEvent(travelerTowerView(s));
  for (const choice of event?.choices ?? []) {
    if (!choice.effects?.some(effect => ['card', 'card-offer', 'heal-roll'].includes(effect.type))) continue;
    const target = choice.target ?? null;
    const check = resolveTravelerVerb(s, choice.id, target);
    if (check.allowed) return verb(choice.id, target);
    if (check.offers?.length) return verb(choice.id, target, { pick: check.offers[0].id });
  }
  return null;
}

export function oldAction(state) {
  while (state.mode?.startsWith('bridge')) state = state.v6 ?? state.v5 ?? state.v4 ?? state.v3;
  let command;
  if (state.mode === 'tower') command = policy(state, { deliver: true });
  else if (state.mode === 'hamlet') command = state.activeLeg ? hamletPolicy(state, { deliver: true }) :
    verb('embark', state.openCommission.packId, { routeKind: 'commission', loadout: hamletLoadout(state) });
  else if (state.mode === 'climb') command = climbAction(state, { events: CLIMB_EVENTS });
  else if (state.mode === 'eras') command = eraAction(state, { witness: 'custody' });
  else if (['sceneCombat', 'duel'].includes(state.scene.kind)) command = fightAction(state);
  else if (state.scene.kind === 'room') {
    const cipher = currentRoom(state)?.choices?.decrypt;
    command = cipher && !state.items.includes(CIPHER_STRIP) ?
      verb('decrypt', cipher.targetId, 'short-short-long') : verb('pass');
  } else {
    assert.equal(state.scene.kind, 'endpoint');
    const id = state.scene.world === 'kiln' ? 'colossus' : 'sovereign';
    command = resolveWorldVerb(state, 'attack', id).allowed ? verb('attack', id) : verb('duel', id);
  }
  return stamp(state, command);
}

export function memorySlot(raw = null, options = {}) {
  const values = new Map(raw === null ? [] : [[WORLDS_SAVE_KEY, raw]]);
  const writes = [];
  let meta, queue = Promise.resolve();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem(key, value) {
      writes.push(key);
      storage.beforeWrite?.(key);
      values.set(key, value);
    },
  };
  const exclusive = fn => {
    const next = queue.then(() => {
      storage.beforeTurn?.();
      return fn(meta, replacement => { meta = replacement; });
    });
    queue = next.catch(() => {});
    return next;
  };
  const codec = worldsTravelerCodec(storage, options);
  return { values, writes, storage, exclusive, codec, get raw() { return storage.getItem(WORLDS_SAVE_KEY); },
    open: () => openCoordinatedWorldsTravelerSlot(storage, exclusive, options) };
}
