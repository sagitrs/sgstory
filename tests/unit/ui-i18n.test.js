import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CARD_FLAGS, CARD_TYPES, INTENT_TYPES, NODE_TYPES, PHASES, RARITIES, STATUS_IDS } from '../../src/engine/types.js';
import { intentName, label, loadLocale, LOCALE_KEY, saveLocale, translateReason, translator, worldCopy } from '../../src/ui/i18n.js';
import { createDefaultWorldRegistry, CURSE_CARDS, listHeroClasses, STATUS_CARDS } from '../../src/worlds/index.js';

const locales = ['en', 'zh'];
function bilingual(read, key) {
  for (const locale of locales) {
    const value = read(locale);
    assert.ok(value?.trim(), `${locale}: ${key}`);
    if (locale === 'zh') {
      assert.match(value, /[\u4e00-\u9fff]/u, key);
      assert.doesNotMatch(value, /[a-z]/iu, key);
    } else {
      assert.match(value, /[a-z]/iu, key);
    }
  }
}
function entry(def, ...fields) {
  for (const field of ['name', ...fields]) {
    bilingual(locale => worldCopy(locale, def, field), `${def.id}.${field}`);
    assert.equal(worldCopy('en', def, field), def[field]);
  }
}

test('all canonical world copy has real translations in both languages', () => {
  const registry = createDefaultWorldRegistry();
  assert.equal(registry.length, 4);
  const totals = { blessings: 0, relics: 0, events: 0 };
  const cardIds = new Set();
  for (const hero of listHeroClasses()) {
    entry(hero);
    bilingual(locale => label(locale, 'archetype', hero.id), hero.id);
    for (const card of [...hero.starterCards, ...hero.classCards]) {
      cardIds.add(card.id);
      entry(card);
    }
  }
  for (const pack of registry) {
    entry(pack, 'subtitle');
    for (const node of pack.topology.nodes ?? []) entry(node);
    if (!pack.pools) continue;
    bilingual(locale => label(locale, 'worldOrigin', pack.floor), pack.id);
    const { cards, extraCards = [], blessings, relics, enemies, events } = pack.pools;
    for (const card of [...cards, ...extraCards]) { cardIds.add(card.id); entry(card); }
    totals.blessings += blessings.length;
    totals.relics += relics.length;
    totals.events += events.length;
    [...blessings, ...relics].forEach(def => entry(def, 'description'));
    for (const encounter of Object.values(enemies).flat()) {
      entry(encounter);
      for (const enemy of [...encounter.enemies, ...(encounter.summons ?? [])]) {
        entry(enemy);
        for (const intent of enemy.intents) bilingual(locale => intentName(locale, intent), intent.name);
      }
    }
    for (const event of events) {
      entry(event, 'description');
      event.choices.forEach(choice => entry(choice, 'description'));
    }
  }
  for (const card of [...STATUS_CARDS, ...CURSE_CARDS]) { cardIds.add(card.id); entry(card); }
  assert.equal(cardIds.size, 73);
  assert.deepEqual(totals, { blessings: 9, relics: 9, events: 6 });
});

test('every engine enum member displayed by the UI has bilingual labels', () => {
  const groups = {
    rarity: Object.values(RARITIES), cardType: Object.values(CARD_TYPES),
    status: Object.values(STATUS_IDS), shortStatus: Object.values(STATUS_IDS), statusHelp: Object.values(STATUS_IDS),
    keyword: [...Object.values(CARD_FLAGS), 'power'], node: Object.values(NODE_TYPES),
    intent: Object.values(INTENT_TYPES), phase: Object.values(PHASES),
    action: ['advance', 'skip-reward', 'rest', 'smith', 'cancel', 'open', 'remove', 'leave-shop', 'return-to-base'],
  };
  for (const [group, ids] of Object.entries(groups)) {
    for (const id of ids) bilingual(locale => label(locale, group, id), `${group}.${id}`);
  }
  bilingual(locale => translator(locale)('unplayable'), 'unplayable');
  assert.equal(translator('zh')('unplayable'), '不可打出');
  assert.equal(translator('zh')('release'), '松手打出');
  assert.equal(translator('en')('release'), 'Release to play');
});

test('S12 toolbar, dialogs, shop and pile shortcuts have bilingual copy', () => {
  for (const key of ['details', 'cardDetails', 'actorDetails', 'liveForecast', 'actorIntent', 'actorStatuses',
    'noIntent', 'noStatuses', 'sold', 'shortHint', 'shortMapHint', 'shopHint', 'blessingHint',
    'restHint', 'treasureHint', 'rewardHint', 'baseHint', 'statusOverflow']) {
    bilingual(locale => translator(locale)(key, 3), key);
  }
  bilingual(locale => translator(locale)('pileCount', label(locale, 'pile', 'drawPile'), 5), 'pileCount');
  bilingual(locale => translator(locale)('inspectOfferRelic', locale === 'zh' ? '嵌铆钉' : 'Lodged Rivet'), 'inspectOfferRelic');
});

test('S14 Settings uses the locked bilingual vocabulary', () => {
  const locked = {
    settings: ['Settings', '设置'], language: ['Language', '语言'], currentRun: ['Current run', '当前挑战'],
    records: ['Records', '记录'], runSeed: ['Run seed', '本局种子'], copySeed: ['Copy seed', '复制种子'],
    copied: ['Copied', '已复制'], retryRun: ['Retry same seed', '使用相同种子重试'], confirmRetry: ['Confirm retry', '确认重试'],
    abandonRun: ['Abandon to Base', '放弃本局并返回据点'], confirmAbandon: ['Confirm abandon', '确认放弃'],
    returnToBase: ['Return to Floor 20', '返回20层据点'], newRun: ['New run', '新开一局'],
    randomSeed: ['Random if blank', '留空则随机生成'], keepPlaying: ['Keep playing', '继续当前挑战'],
    back: ['Back', '返回'], close: ['Close', '关闭'], runHistory: ['Run History', '战史'], recentResults: ['Recent results', '最近结果'],
  };
  for (const [key, expected] of Object.entries(locked)) assert.deepEqual(locales.map(locale => translator(locale)(key)), expected);
});

test('treasure reveal copy distinguishes claiming loot from skipping a card draft', () => {
  for (const [key, en, zh] of [
    ['treasureOpened', 'Treasure Opened', '宝箱已开启'],
    ['treasureOpenedSubtitle', 'You found these spoils inside the chest.', '你从宝箱中获得了以下战利品。'],
    ['treasureSpoils', 'Treasure Spoils', '宝箱战利品'],
    ['floorRelicsCollected', 'All floor relics already collected.', '本层遗物已全部收集。'],
    ['continueTreasure', 'Continue', '收下并继续'],
    ['continueTreasureRules', 'Return to the map.', '收下战利品并返回地图。'],
  ]) {
    bilingual(locale => translator(locale)(key), key);
    assert.equal(translator('en')(key), en);
    assert.equal(translator('zh')(key), zh);
  }
});

test('inline preview vocabulary is bilingual, with localized stats, damage, destination and upgrade templates', () => {
  for (const [key, args] of [
    ['previewHp', ['17→9']], ['previewBlock', ['0→5 (+5)']], ['previewEnergy', ['2→4']],
    ['previewLethal', ['17→0']], ['previewDefeat', []], ['previewThorns', ['75→73']], ['previewAllDamage', [12]],
    ['previewKills', [1, 2]], ['previewDraw', [2]], ['previewDrawBonus', [1]], ['previewGold', ['151→103']],
    ['previewBuyRelic', ['◆']], ['previewPickRemoval', [75]], ['previewRemove', ['◆', '10→9']],
    ['previewUpgradeDamage', [6, 9]], ['previewUpgrade', ['◆ → ◆+', '6→9']],
    ['previewLeaveEvent', []], ['previewCollect', []], ['previewSkip', []], ['previewReturn', []],
  ]) bilingual(locale => translator(locale)(key, ...args), key);
  assert.equal(translator('en')('previewPortal', 22, 'Mirror Marsh'), 'Enter F22 · Mirror Marsh');
  assert.equal(translator('zh')('previewPortal', 22, '镜沼泽'), '前往 22层 · 镜沼泽');
  assert.equal(translator('en')('previewKills', 1, 2), 'Kills 1/2');
  assert.equal(translator('zh')('previewKills', 1, 2), '击杀 1/2');
});

test('Inspector labels match the locked English and Simplified Chinese copy', () => {
  const pairs = {
    copy: [
      ['inspectorTitle', 'Card Inspector', '卡牌检视'], ['deck', 'Deck', '牌组'], ['relics', 'Relics', '遗物'],
      ['blessings', 'Blessings', '祝福'], ['allCards', 'All', '全部'], ['any', 'Any', '全部'],
      ['rarity', 'Rarity', '稀有度'], ['origin', 'Origin', '来源'], ['originClass', 'Class', '职业'],
      ['upgradedOnly', 'Upgraded only', '仅已升级'], ['auto', 'Auto', '自动'], ['filters', 'Filters', '筛选'],
      ['clearFilters', 'Clear filters', '清除筛选'], ['sort', 'Sort', '排序'], ['back', 'Back', '返回'],
      ['orderHidden', 'Order hidden', '顺序隐藏'], ['noRelics', 'No Relics yet', '暂无遗物'],
      ['noBlessings', 'No Blessings yet', '暂无祝福'], ['noMatches', 'No matches', '无匹配项'],
    ],
    inspectorZone: [['run', 'Run', '本局'], ['drawPile', 'Draw pile', '抽牌堆'],
      ['discardPile', 'Discard pile', '弃牌堆'], ['exhaustPile', 'Exhaust pile', '消耗堆']],
    cardType: [['attack', 'Attack', '攻击'], ['skill', 'Skill', '技能'], ['power', 'Power', '能力'],
      ['status', 'Status', '状态'], ['curse', 'Curse', '诅咒']],
    rarity: [['starter', 'Starter', '初始'], ['common', 'Common', '普通'], ['uncommon', 'Uncommon', '罕见'],
      ['rare', 'Rare', '稀有'], ['special', 'Special', '特殊']],
    worldOrigin: [['21', 'Kiln', '烬炉'], ['22', 'Marsh', '镜沼'], ['23', 'Spire', '星塔']],
    timing: [['onCombatStart', 'Combat start', '战斗开始'], ['onTurnStart', 'Turn start', '回合开始'],
      ['onTurnEnd', 'Turn end', '回合结束'], ['pickup', 'On pickup', '获得时']],
    scope: [['floor', 'This floor', '仅本层'], ['run', 'This run', '整局']],
    inspectorSort: [['name', 'Name A–Z', '名称 A–Z'], ['copies', 'Copies high–low', '数量多到少'],
      ['energy', 'Energy low–high', '能量低到高']],
  };
  for (const [group, entries] of Object.entries(pairs)) {
    for (const [key, en, zh] of entries) {
      const read = locale => group === 'copy' ? translator(locale)(key) : label(locale, group, key);
      assert.deepEqual(locales.map(read), [en, zh], `${group}.${key}`);
    }
  }
  for (const key of ['exhaust', 'innate', 'retain', 'ethereal', 'power', 'unplayable']) {
    bilingual(locale => label(locale, 'keywordHelp', key), key);
  }
});

test('locale persistence uses only the locale key and overrides navigator defaults', () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  assert.equal(LOCALE_KEY, 'sgstory.locale.v1');
  assert.equal(saveLocale(storage, 'zh'), true);
  assert.equal(loadLocale(storage, { language: 'en-US' }), 'zh');
  assert.equal(saveLocale(storage, 'en'), true);
  assert.equal(loadLocale(storage, { language: 'zh-CN' }), 'en');
  assert.equal(saveLocale(storage, 'fr'), false);
  assert.deepEqual([...values], [[LOCALE_KEY, 'en']]);
});

test('locale smart default handles invalid data and unavailable or blocked storage', () => {
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  for (const storage of [undefined, null, {}, { getItem: () => 'fr' }, { getItem: () => '"zh"' }, blocked]) {
    for (const language of ['zh-CN', 'zh-TW', 'ZH-Hant']) assert.equal(loadLocale(storage, { language }), 'zh');
    for (const language of ['en-US', 'fr', '']) assert.equal(loadLocale(storage, { language }), 'en');
    assert.equal(loadLocale(storage), 'en');
  }
  assert.equal(saveLocale(null, 'en'), false);
  assert.equal(saveLocale(blocked, 'zh'), false);
});

test('user notices translate engine reasons without exposing command or target IDs', () => {
  assert.equal(translateReason('zh', 'playCard: Not enough energy'), '能量不足');
  assert.equal(translateReason('zh', 'shop: not enough gold (requires 75)'), '金币不足');
  assert.equal(translateReason('zh', 'PLAY_CARD: illegal target: enemy-9'), '目标无效');
  assert.equal(translateReason('en', 'SELECT_NODE: node is not reachable: f21-r3-n1'), 'That destination is not reachable.');
  assert.equal(translateReason('zh', 'END_TURN: not legal in phase map'), '当前无法执行该行动。');
  assert.equal(translateReason('zh', null), null);
});
