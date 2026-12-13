import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventLine, routeStrip, routeSummary, shopDelta } from '../../src/ui/arc-route-copy.js';

const CONTRACT = { accepted: true, stamps: [], required: 2, itemId: 'sealed-forge-core', buildReady: true };
const ROWS = [{ row: 4, types: ['shop'] }, { row: 5, types: ['normal'] }];
const ROUTE = { depth: 'tower:21', row: 3, contract: CONTRACT, rows: ROWS };

test('routeStrip and routeSummary render the exact bilingual climb line', () => {
  assert.deepEqual(routeStrip({ ...ROUTE, locale: 'zh-CN' }),
    { position: 'F21 R3/11', seals: '印 0/2', material: '缺炉芯', landmarks: ['店', '战'] });
  assert.deepEqual(routeStrip({ ...ROUTE, locale: 'en' }),
    { position: 'F21 R3/11', seals: '0/2 seals', material: 'No core', landmarks: ['Shop', 'Fight'] });
  assert.equal(routeSummary({ ...ROUTE, locale: 'zh-CN' }), 'F21 R3/11 · 印 0/2 · 缺炉芯 · 店 → 战');
  assert.equal(routeSummary({ ...ROUTE, locale: 'en' }), 'F21 R3/11 · 0/2 seals · No core · Shop → Fight');
});

test('routeStrip separates unsigned, build, ready and deliverable contract states', () => {
  const strip = (contract, locale = 'zh-CN') => routeStrip({ ...ROUTE, contract, locale });
  assert.equal(strip({ accepted: false, itemId: 'sealed-forge-core' }).seals, '未签');
  assert.equal(strip({ accepted: true, required: 2, buildReady: false, itemId: 'sealed-forge-core' }).material, '缺构筑');
  assert.equal(strip({ ...CONTRACT, canDeliver: true }).material, '可交付');
  assert.equal(strip({ accepted: true, required: 2, material: true, itemId: 'sealed-forge-core' }).material, '备齐');
  assert.equal(strip({ accepted: false, itemId: 'sealed-forge-core' }, 'en').seals, 'Unsigned');
  assert.equal(strip({ accepted: true, required: 2, buildReady: false, itemId: 'sealed-forge-core' }, 'en').material,
    'Build needed');
  assert.equal(strip({ ...CONTRACT, canDeliver: true }, 'en').material, 'Ready to deliver');
  assert.equal(strip({ accepted: true, required: 2, material: true, itemId: 'sealed-forge-core' }, 'en').material,
    'Core ready');
});

test('routeStrip keeps forks, unknowns, terminal rows and transitions honest', () => {
  const strip = (patch, locale = 'zh-CN') => routeStrip({ ...ROUTE, ...patch, locale });
  const forkRows = [{ row: 4, types: ['normal', 'elite', 'normal'] }, { row: 5, types: ['rest'] }];
  assert.deepEqual(strip({ rows: forkRows }).landmarks, ['战/精', '休']);
  assert.deepEqual(strip({ rows: forkRows }, 'en').landmarks, ['Fight/Elite', 'Rest']);
  assert.deepEqual(strip({ rows: [{ row: 5, types: ['normal'] }] }).landmarks, ['?', '战']);
  assert.deepEqual(strip({ rows: [{ row: 4, types: ['mystery'] }, { row: 5, types: ['wat'] }] }).landmarks, ['?', '?']);
  assert.deepEqual(strip({ row: 11, rows: [{ row: 12, types: ['normal'] }] }).landmarks, ['—', '—']);
  assert.equal(routeSummary({ ...ROUTE, row: 11, rows: [], locale: 'zh-CN' }), 'F21 R11/11 · 印 0/2 · 缺炉芯');
  assert.deepEqual(strip({ row: null }).landmarks, ['?', '?']);
  assert.equal(strip({ row: null }).position, 'F21');
  assert.equal(routeSummary({ ...ROUTE, row: null, locale: 'zh-CN' }), 'F21 · 印 0/2 · 缺炉芯 · ? → ?');
  assert.deepEqual(routeStrip({}), { position: '—', seals: '', material: '', landmarks: ['?', '?'] });
});

test('eventLine matches the authored bilingual repairman and scavenger rows', () => {
  const line = (eventId, choiceId, locale) => eventLine({ eventId, choiceId, locale });
  assert.equal(line('patchwork-repairman', '', 'zh-CN'), '巴林的护膝松了，需要你扶住。');
  assert.equal(line('patchwork-repairman', '', 'en'), 'Bardin needs you to steady his knee brace.');
  assert.equal(line('patchwork-repairman', 'lend-a-hand', 'zh-CN'), '扶稳膝盖 · 7 HP · 选一张强化');
  assert.equal(line('patchwork-repairman', 'lend-a-hand', 'en'), 'Steady the knee · 7 HP · Upgrade one card');
  assert.equal(line('patchwork-repairman', 'refit', 'en'),
    'Refit your kit · 60G · Remove one card and upgrade one card');
  assert.equal(line('patchwork-repairman', 'trade-card', 'zh-CN'), '换一件备件 · 交出一件合格遗物 · 换取零件线索');
  assert.equal(line('scavenger-in-the-rubble', '', 'zh-CN'), '铁背要取回石板下的零件。');
  assert.equal(line('scavenger-in-the-rubble', 'lift', 'en'), 'Lift · 7 HP · Recover parts');
  assert.equal(line('scavenger-in-the-rubble', 'pay', 'zh-CN'), '买备件 · 45G');
  assert.equal(line('scavenger-in-the-rubble', 'scrap', 'en'), 'Sell scrap · Remove one common card · +25G');
  // A broken 0G quote must not rewrite the authored static refit cost.
  assert.equal(line('patchwork-repairman', 'refit', 'zh-CN'), '整修行装 · 60G · 移除一张牌并强化一张');
});

test('eventLine degrades unknown ids to null without leaking raw ids', () => {
  assert.equal(eventLine({ eventId: 'unknown-event', choiceId: 'lift', locale: 'en' }), null);
  assert.equal(eventLine({ eventId: 'patchwork-repairman', choiceId: 'unknown-choice', locale: 'zh-CN' }), null);
  assert.equal(eventLine({ eventId: 'scavenger-in-the-rubble', choiceId: 'refit', locale: 'en' }), null);
  assert.equal(eventLine(), null);
});

const S0 = { gold: 30, price: 25, materialPrice: 30, materialId: 'sealed-forge-core', action: 'smith' };

test('shopDelta renders the exact post-smith core-competition line', () => {
  assert.deepEqual(shopDelta({ ...S0, locale: 'zh-CN' }),
    { left: 5, shortfall: 0, text: '锻造后余 5G，买封印炉芯还差 25G' });
  assert.deepEqual(shopDelta({ ...S0, locale: 'en' }),
    { left: 5, shortfall: 0, text: 'Smithing leaves 5 G, 25 G short of the Sealed Forge Core' });
  // The string-'0' route really has 31 gold, so the recomputed gap is 24.
  assert.deepEqual(shopDelta({ ...S0, gold: 31, locale: 'zh-CN' }),
    { left: 6, shortfall: 0, text: '锻造后余 6G，买封印炉芯还差 24G' });
  assert.deepEqual(shopDelta({ ...S0, gold: '31', locale: 'en' }),
    { left: 6, shortfall: 0, text: 'Smithing leaves 6 G, 24 G short of the Sealed Forge Core' });
});

test('shopDelta suppresses the core gap when owned and reports true shortfall', () => {
  assert.deepEqual(shopDelta({ ...S0, owned: true, locale: 'zh-CN' }),
    { left: 5, shortfall: 0, text: '可买 · 余 5 G' });
  assert.deepEqual(shopDelta({ ...S0, owned: true, locale: 'en' }),
    { left: 5, shortfall: 0, text: 'Affordable · 5 G left' });
  assert.deepEqual(shopDelta({ ...S0, gold: 20, locale: 'zh-CN' }), { left: -5, shortfall: 5, text: '差 5 G' });
  assert.deepEqual(shopDelta({ ...S0, gold: 20, locale: 'en' }), { left: -5, shortfall: 5, text: 'Short 5 G' });
  assert.deepEqual(shopDelta({ gold: null, price: 25 }), { left: null, shortfall: null, text: '' });
});
