import assert from 'node:assert/strict';
import test from 'node:test';
import { stageStagger, stageStrike } from '../../src/ui/combat-impact-view.js';
import { standee } from '../../src/ui/battle-standees.js';

const point = (left, top) => ({ left, top, width: 0, height: 0 });
const tile = (x, y, hero = false) => ({ hero, aim: point(x, y), rect: point(0, 0) });

test('Standard winds up and holds a deep dash toward the aim centroid', () => {
  const { at, attack, recoils } = stageStrike(tile(20, 50, true), [tile(60, 20), tile(80, 80)], 0);
  assert.equal(at, 135);
  assert.deepEqual(attack.map(([time, pose]) => [time, pose.translate, pose.scale]), [
    [0, '0px 0px', '1 1'], [60, '-6px 0px', '1.05 0.95'], [135, '17px 0px', '0.96 1.04'],
    [195, '17px 0px', '0.96 1.04'], [375, '0px 0px', '1 1'],
  ]);
  for (const recoil of recoils) {
    assert.deepEqual(recoil.map(([time]) => time), [134, 135, 195, 300]);
    assert.deepEqual(recoil[1][1], recoil[2][1]);
    assert.equal(recoil[1][1].scale, '0.93 1.06');
    assert.ok(Math.abs(Math.hypot(...recoil[1][1].translate.split(' ').map(parseFloat)) - 9) < 1e-12);
  }
  assert.ok(parseFloat(recoils[0][1][1].translate.split(' ')[1]) < 0);
  assert.ok(parseFloat(recoils[1][1][1].translate.split(' ')[1]) > 0);
  for (const [hero, cap, fraction] of [[true, 36, .34], [false, 26, .30]]) {
    for (const distance of [2, 600]) {
      const strike = stageStrike(tile(0, 0, hero), [tile(distance, 0)], 0, 'standard');
      assert.equal(parseFloat(strike.attack[2][1].translate), Math.min(cap, fraction * distance));
    }
  }
});

test('Standard staggers enemy starts by 260ms and hero recoil segments stay disjoint', () => {
  const turns = [0, 1, 2].map(index => stageStrike(tile(70, 50), [tile(10, 50, true)], index * stageStagger('standard')));
  assert.deepEqual(turns.map(strike => strike.at), [135, 395, 655]);
  assert.deepEqual(turns.map(strike => strike.recoils[0].map(([time]) => time)), [
    [134, 135, 195, 300], [394, 395, 455, 560], [654, 655, 715, 820],
  ]);
});

test('Fast uses simultaneous micro-lunges with no windup or contact hold', () => {
  assert.equal(stageStagger('fast'), 0);
  for (const [hero, distance] of [[true, 7], [false, 5]]) {
    const { at, attack, recoils } = stageStrike(tile(10, 10, hero), [tile(100, 10)], 0, 'fast');
    assert.equal(at, 32);
    assert.deepEqual(attack.map(([time, pose]) => [time, pose.translate, pose.scale]), [
      [0, '0px 0px', '1 1'], [32, `${distance}px 0px`, '0.99 1.01'], [95, '0px 0px', '1 1'],
    ]);
    assert.deepEqual(recoils[0].map(([time, pose]) => [time, pose.translate, pose.scale]), [
      [31, '0px 0px', '1 1'], [32, '3px 0px', '0.97 1.02'], [100, '0px 0px', '1 1'],
    ]);
  }
});

test('standee keeps a single inline style with both SVG and WebP feet coordinates', () => {
  const [opening] = standee({}, 'warrior').split('>');
  assert.equal(opening.match(/ style=/g).length, 1);
  assert.match(opening, /style="--webp-feet-x:44\.1318%;--webp-feet-y:96\.875%;--breath-y:93%"/);
});
