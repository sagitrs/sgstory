import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playCase } from '../support/player.mjs';

const playCounter = fn => playCase(fn, 'src/cli/examples/provision-order.mjs');
async function stop(p) {
  p.send('quit');
  assert.deepEqual(await p.exit(), { code: 0, signal: null });
  assert.equal(p.stderr, '');
}
async function restartAt(create, p, slot, view) {
  const status = await p.command('status');
  assert.match(await p.command('save ' + slot), new RegExp('已保存：' + slot));
  await stop(p);
  const fresh = create();
  assert.match(await fresh.frame(), /1\. Start a provision order/);
  const loaded = await fresh.command('load ' + slot);
  assert.match(loaded, new RegExp('已读取：' + slot));
  assert.match(loaded, view);
  assert.equal(await fresh.command('status'), status);
  return fresh;
}

test('player resumes quantity quote and paid receipt in new processes', () => playCounter(async create => {
  let p = create();
  await p.frame();
  assert.match(await p.command('1'), /Choose quantity/);
  p = await restartAt(create, p, 'quantity', /2\. Two packs/);
  assert.match(await p.command('2'), /Quote: 2 pack\(s\) for 6 coins/);
  p = await restartAt(create, p, 'quote', /1\. Pay 6 coins/);
  assert.match(await p.command('status'), /Coins: 6; packed: 0; shelf: 2\.\n动作数: 2；随机消费: 0/);
  assert.match(await p.command('1'), /Paid 6 coins and packed 2 ration pack\(s\)/);
  p = await restartAt(create, p, 'receipt', /Receipt[\s\S]*挑战结束/);
  const paid = await p.command('status');
  assert.match(paid, /Coins: 0; packed: 2; shelf: 0\.\n动作数: 3；随机消费: 0/);
  assert.match(await p.command('1'), /\[UNKNOWN_CHOICE\]/);
  assert.equal(await p.command('status'), paid);
  await stop(p);
}));

test('player cancels the first and last steps then selects a different quantity', () => playCounter(async create => {
  let p = create();
  await p.frame();
  assert.match(await p.command('1'), /-1\. Cancel this order/);
  const quantity = await p.command('status');
  assert.match(await p.command('0'), /\[NAV_NO_PARENT\]/);
  assert.equal(await p.command('status'), quantity);
  assert.match(await p.command('-1'), /Order cancelled[\s\S]*1\. Start a provision order/);
  assert.match(await p.command('status'), /Coins: 6; packed: 0; shelf: 2\.\n动作数: 2；随机消费: 0/);
  assert.match(await p.command('1'), /Choose quantity/);
  assert.match(await p.command('2'), /1\. Pay 6 coins/);
  assert.match(await p.command('-1'), /Order cancelled[\s\S]*1\. Start a provision order/);
  p = await restartAt(create, p, 'cancelled', /1\. Start a provision order/);
  assert.match(await p.command('status'), /Coins: 6; packed: 0; shelf: 2\.\n动作数: 5；随机消费: 0/);
  assert.match(await p.command('1'), /Choose quantity/);
  assert.match(await p.command('1'), /1\. Pay 3 coins/);
  assert.match(await p.command('1'), /Paid 3 coins and packed 1 ration pack/);
  assert.match(await p.command('status'), /Coins: 3; packed: 1; shelf: 1\.\n动作数: 8；随机消费: 0/);
  await stop(p);
}));

test('player resumes an unfillable quote without losing stock changes or paying', () => playCounter(async create => {
  let p = create();
  await p.frame();
  await p.command('1');
  assert.match(await p.command('2'), /1\. Pay 6 coins\n/);
  assert.match(await p.command('2'), /The other traveller bought one pack/);
  p = await restartAt(create, p, 'short', /1\. Pay 6 coins（不可选：Not enough packs/);
  const short = await p.command('status');
  assert.match(short, /Coins: 6; packed: 0; shelf: 1\.\n动作数: 3；随机消费: 0/);
  assert.match(await p.command('1'), /\[CONDITION\].*Not enough packs/);
  assert.equal(await p.command('status'), short);
  assert.match(await p.command('-1'), /Order cancelled/);
  assert.match(await p.command('1'), /2\. Two packs（不可选：Not enough packs/);
  assert.match(await p.command('1'), /1\. Pay 3 coins/);
  assert.match(await p.command('1'), /Paid 3 coins/);
  assert.match(await p.command('status'), /Coins: 3; packed: 1; shelf: 0\.\n动作数: 7；随机消费: 0/);
  await stop(p);
}));
