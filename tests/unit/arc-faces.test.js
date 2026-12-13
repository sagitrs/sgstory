import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftHint, effectiveFaceKey, storyFace, upgradeComparison } from '../../src/ui/arc-faces.js';

const snapshot = value => JSON.parse(JSON.stringify(value));

test('storyFace restores identity, cost and payment fields without mutating inputs', () => {
  const instance = { id: 'card-11', cardId: 'twin-cut', upgraded: true, bloodCost: 2, hpCost: 1 };
  const print = { name: 'Twin Cut+', cost: 0, artPath: './assets/art/cards/twin-cut.webp', hasArt: true,
    micro: 'm', rules: 'r', keywords: ['multi', 7] };
  const before = snapshot({ instance, print });
  assert.deepEqual(storyFace(instance, print), {
    id: 'card-11', cardId: 'twin-cut', name: 'Twin Cut+', cost: 0, upgraded: true,
    artPath: './assets/art/cards/twin-cut.webp', hasArt: true, fallbackIcon: 'attack',
    micro: 'm', rules: 'r', keywords: ['multi'], bloodCost: 2, hpCost: 1,
  });
  assert.deepEqual(snapshot({ instance, print }), before);
});

test('storyFace keeps cost 0, null and absent distinct instead of fabricating 0', () => {
  assert.equal(storyFace({ id: 'card-3', cardId: 'strike' }, { cost: 0 }).cost, 0);
  assert.equal(storyFace({ id: 'card-3', cardId: 'strike', cost: null }).cost, null);
  const unknown = storyFace({ id: 'card-9', cardId: 'mystery-card' });
  assert.equal(unknown.cost, undefined);
  assert.notEqual(unknown.cost, 0);
});

test('storyFace never promotes a definition id and keeps Masterwork single-dimensional', () => {
  const definition = storyFace({ id: 'twin-cut', name: 'Twin Cut', cost: 1, type: 'attack', pool: 'class', effects: [] });
  assert.equal(definition.id, null);
  assert.equal(definition.cardId, 'twin-cut');
  const masterwork = storyFace({ id: 'card-7', cardId: 'thousand-forge-chisel', upgraded: true, forgeRank: 2,
    masterworkRemaining: 1 }, { name: '千锻凿', cost: null, upgraded: true, masterworkRemaining: 1, keywords: [] });
  assert.deepEqual(masterwork, {
    id: 'card-7', cardId: 'thousand-forge-chisel', name: '千锻凿', cost: null, upgraded: false,
    artPath: './assets/art/cards/kiln-tap.webp', hasArt: true, fallbackIcon: 'attack',
    micro: '', rules: '', keywords: [], forgeRank: 2, masterworkRemaining: 1,
  });
});

test('storyFace falls back cleanly for partial, absent and throwing printers', () => {
  const partial = storyFace({ id: 'card-3', cardId: 'strike' }, { cost: 0 });
  assert.equal(partial.name, 'Strike');
  assert.equal(partial.cost, 0);
  const throwing = storyFace({ id: 'card-3', cardId: 'strike' }, () => { throw new Error('printer'); });
  assert.equal(throwing.name, 'Strike');
  assert.equal(throwing.cost, 1);
  assert.deepEqual(throwing.keywords, []);
  assert.equal(throwing.artPath, './assets/art/cards/strike.webp');
  assert.equal(storyFace({ id: 'card-3', cardId: 'strike' }).hasArt, true);
});

test('effectiveFaceKey groups equal effective copies and ignores instance ids', () => {
  const base = { cardId: 'grit', upgraded: false, cost: 1 };
  assert.equal(effectiveFaceKey({ ...base, id: 'card-12' }), effectiveFaceKey({ ...base, id: 'card-99' }));
  const seen = new Set([effectiveFaceKey(base)]);
  for (const variant of [
    { ...base, upgraded: true }, { ...base, forgeRank: 2 }, { ...base, masterworkRemaining: 0 },
    { ...base, cost: 0 }, { ...base, cost: null }, { cardId: 'grit', upgraded: false },
    { ...base, micro: 'x' }, { ...base, rules: 'x' }, { ...base, keywords: ['x'] },
    { ...base, bloodCost: 0 }, { ...base, hpCost: 0 }, { ...base, rivet: 'ready' }, { ...base, attached: 'card-1' },
  ]) {
    const key = effectiveFaceKey(variant);
    assert.equal(seen.has(key), false, JSON.stringify(variant));
    seen.add(key);
  }
  assert.equal(effectiveFaceKey({ cardId: 'grit' }), effectiveFaceKey({ cardId: 'grit', rivet: 'none' }));
  assert.equal(effectiveFaceKey({ cardId: 'grit', attachment: 'a' }),
    effectiveFaceKey({ cardId: 'grit', attached: 'a' }));
});

test('draftHint emits the designated warrior pair verbatim in both directions', () => {
  const grit = { id: 'card-12', cardId: 'grit' };
  const twinCut = { id: 'card-11', cardId: 'twin-cut' };
  assert.equal(draftHint({ candidate: grit, deck: [twinCut], locale: 'zh-CN' }), '先斗志，双斩两击共多 4 基础伤害');
  assert.equal(draftHint({ candidate: grit, deck: [twinCut], locale: 'en' }), 'Grit first · Twin Cut +4 over two hits');
  assert.equal(draftHint({ candidate: twinCut, deck: [grit], locale: 'zh-CN' }), '先斗志，双斩两击共多 4 基础伤害');
  assert.equal(draftHint({ candidate: twinCut, deck: [grit], locale: 'en' }), 'Grit first · Twin Cut +4 over two hits');
});

test('draftHint emits the designated rogue venom-weak pair verbatim', () => {
  const venomBlade = { id: 'card-13', cardId: 'venom-blade' };
  const neutralize = { id: 'card-2', cardId: 'neutralize' };
  assert.equal(draftHint({ candidate: venomBlade, deck: [neutralize], locale: 'zh-CN' }), '虚弱减轻来袭，等毒发作');
  assert.equal(draftHint({ candidate: venomBlade, deck: [neutralize], locale: 'en' }),
    'Weaken their hits while poison ticks');
});

test('draftHint stays silent without a proven owned partner', () => {
  const grit = { id: 'card-12', cardId: 'grit' };
  assert.equal(draftHint({ candidate: grit, deck: [{ id: 'card-1', cardId: 'strike' }], locale: 'en' }), undefined);
  assert.equal(draftHint({ candidate: grit, deck: [grit], locale: 'zh-CN' }), undefined);
  assert.equal(draftHint({ candidate: grit, deck: [{ id: 'card-2', cardId: 'defend' }], locale: 'en' }), undefined);
  assert.equal(draftHint({ candidate: { cardId: 'not-a-card' }, deck: [], locale: 'en' }), undefined);
  assert.equal(draftHint(), undefined);
});

const DECK = [
  { id: 'card-1', cardId: 'strike' },
  { id: 'card-2', cardId: 'defend' },
  { id: 'card-11', cardId: 'twin-cut' },
  { id: 'card-12', cardId: 'grit' },
];
const ALL = ['card-1', 'card-2', 'card-11', 'card-12'];

test('upgradeComparison ranks same-cost direct attack delta before block and deck order', () => {
  const zh = upgradeComparison({ deck: DECK, eligibleIds: ALL, locale: 'zh-CN' });
  assert.equal(zh.id, 'card-11');
  assert.equal(zh.deltaText, '双斩 4×2 → 6×2，同费 +4 基础伤害');
  assert.equal(zh.before.upgraded, false);
  assert.equal(zh.after.upgraded, true);
  assert.equal(zh.before.cost, 1);
  assert.equal(zh.after.cost, 1);
  assert.equal(Object.hasOwn(zh.after, 'forgeRank'), false);
  assert.equal(upgradeComparison({ deck: DECK, eligibleIds: ALL, locale: 'en' }).deltaText,
    'Twin Cut 4×2 → 6×2 · +4 base DMG, same cost');
});

test('upgradeComparison falls back to the best same-cost block', () => {
  const eligibleIds = ['card-2', 'card-12'];
  assert.equal(upgradeComparison({ deck: DECK, eligibleIds, locale: 'zh-CN' }).deltaText,
    '防御 5 → 8，同费 +3 格挡');
  assert.equal(upgradeComparison({ deck: DECK, eligibleIds, locale: 'en' }).deltaText,
    'Defend 5 → 8 · +3 Block, same cost');
});

test('upgradeComparison previews non-numeric, cost-changing and Masterwork upgrades', () => {
  const grit = { deck: [{ id: 'card-12', cardId: 'grit' }], eligibleIds: ['card-12'] };
  assert.equal(upgradeComparison({ ...grit, locale: 'zh-CN' }).deltaText, '强化示例：Grit → Grit+');
  assert.equal(upgradeComparison({ ...grit, locale: 'en' }).deltaText, 'Upgrade preview: Grit → Grit+');
  const tempo = { id: 'tempo-cut', name: 'Tempo Cut', type: 'attack', pool: 'test',
    effects: [{ type: 'attack', amount: 5 }], upgrade: { cost: 2, effects: [{ type: 'attack', amount: 9 }] } };
  assert.equal(upgradeComparison({ deck: [tempo], eligibleIds: ['tempo-cut'], locale: 'en' }).deltaText,
    'Upgrade preview: Tempo Cut → Tempo Cut');
  const chisel = { deck: [{ id: 'card-9', cardId: 'thousand-forge-chisel', forgeRank: 2 }], eligibleIds: ['card-9'] };
  const masterwork = upgradeComparison({ ...chisel, locale: 'zh-CN' });
  assert.equal(masterwork.id, 'card-9');
  assert.equal(masterwork.before.upgraded, false);
  assert.equal(masterwork.after.upgraded, false);
  assert.equal(masterwork.before.forgeRank, 2);
  assert.equal(masterwork.after.forgeRank, 3);
  assert.equal(masterwork.deltaText, '强化示例：Thousand-Forge Chisel → Thousand-Forge Chisel');
});

test('upgradeComparison returns null when nothing eligible matches', () => {
  assert.equal(upgradeComparison({ deck: DECK, eligibleIds: [], locale: 'en' }), null);
  assert.equal(upgradeComparison({ deck: DECK, eligibleIds: ['card-404'], locale: 'en' }), null);
  assert.equal(upgradeComparison(), null);
});
