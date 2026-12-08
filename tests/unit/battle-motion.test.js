import assert from 'node:assert/strict';
import test from 'node:test';
import { stageStrike } from '../../src/ui/combat-impact-view.js';
import { standee } from '../../src/ui/battle-standees.js';

const point = (left, top) => ({ left, top, width: 0, height: 0 });
const tile = (x, y, hero = false) => ({ hero, aim: point(x, y), rect: point(0, 0) });

test('modern attack winds up and holds contact toward the aim centroid', () => {
  const { at, attack, recoils } = stageStrike(tile(20, 50, true), [tile(60, 20), tile(80, 80)], 0);
  assert.equal(at, 65);
  assert.deepEqual(attack.map(([time, pose]) => [time, pose.translate, pose.scale]), [
    [0, '0px 0px', '1 1'], [30, '-3px 0px', '1.03 0.97'], [65, '12px 0px', '0.98 1.02'],
    [95, '12px 0px', '0.98 1.02'], [215, '0px 0px', '1 1'],
  ]);
  for (const recoil of recoils) {
    assert.deepEqual(recoil.map(([time]) => time), [64, 65, 95, 165]);
    assert.deepEqual(recoil[1][1], recoil[2][1]);
    assert.equal(recoil[1][1].scale, '0.96 1.03');
    assert.ok(Math.abs(Math.hypot(...recoil[1][1].translate.split(' ').map(parseFloat)) - 5) < 1e-12);
  }
  assert.ok(parseFloat(recoils[0][1][1].translate.split(' ')[1]) < 0);
  assert.ok(parseFloat(recoils[1][1][1].translate.split(' ')[1]) > 0);
});

test('110ms enemy starts keep the three hero recoil segments disjoint', () => {
  const turns = [0, 110, 220].map(start => stageStrike(tile(70, 50), [tile(10, 50, true)], start));
  assert.deepEqual(turns.map(strike => strike.at), [65, 175, 285]);
  for (const [i, strike] of turns.entries()) {
    assert.equal(strike.attack[2][1].translate, '-9px 0px');
    const [recoil] = strike.recoils;
    assert.equal(recoil[1][1].translate, '-5px 0px');
    if (i) assert.ok(turns[i - 1].recoils[0].at(-1)[0] < recoil[0][0]);
  }
});

test('standee keeps a single inline style with both SVG and WebP feet coordinates', () => {
  const [opening] = standee({}, 'warrior').split('>');
  assert.equal(opening.match(/ style=/g).length, 1);
  assert.match(opening, /style="--webp-feet-x:44\.1318%;--webp-feet-y:96\.875%;--breath-y:93%"/);
});
