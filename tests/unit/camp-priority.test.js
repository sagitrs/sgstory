import test from 'node:test';
import assert from 'node:assert/strict';
import { arcPublic, arcTower, createArc } from '../../src/engine/arc-run.js';
import { createHamletBase, quoteUpgradeTrack } from '../../src/engine/hamlet-base.js';
import { HAMLET_BUILDINGS } from '../../src/worlds/hamlet-rules.js';
import { TAVERN_TABLES } from '../../src/worlds/tavern-tables.js';
import { CAMP_TAVERN_TABLE_COUNT, campPriority } from '../../src/ui/camp-priority.js';
import { parsePortalHash } from '../../src/ui/portal-routes.js';
import { projectReturnsView } from '../../src/ui/portal-view.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';

const lastReturn = { reason: 'duel-win', principalReturned: 15, earnedReturned: 32,
  keptIds: ['leg:1', 'leg:unknown'], hpAfterAid: 24 };
const away = { identity: 'away', location: { floor: 21, row: 3 }, phase: { scene: 'fight' },
  jobLabel: 'Warrior', receipt: lastReturn, locale: 'en' };
const idle = options => campPriority({ identity: 'ready', locale: 'en', ...options });
const quotes = base => HAMLET_BUILDINGS.flatMap(b => b.tracks.map(t => quoteUpgradeTrack(base, t.id)));
const base = createHamletBase();
const next = { kind: 'memory', label: 'Review keepsakes', detail: 'Act I' };

test('camp badge matches the registered Tavern catalog', () => {
  assert.equal(CAMP_TAVERN_TABLE_COUNT, TAVERN_TABLES.length);
});

for (const locale of ['en', 'zh-CN']) {
  const zh = locale === 'zh-CN';
  const jobLabel = zh ? '战士' : 'Warrior';
  const leg = { ...away, jobLabel, locale };
  const place = zh ? 'F21 · 战士 · 第 3 行' : 'F21 · Warrior · Row 3';

  test(`${locale}: unreadable, conflicting and corrupt saves outrank every other action`, () => {
    for (const identity of ['no-traveler', 'conflict', 'recovery', 'corrupt']) {
      const unavailable = identity === 'no-traveler';
      const retry = unavailable || identity === 'conflict';
      const result = campPriority({ ...leg, identity, unavailable, paused: true, phase: { pending: { kind: 'letter' } },
        treasury: 99, tracks: quotes(base) });
      assert.equal(result.kind, 'recovery');
      assert.equal(result.title, retry ? (zh ? '暂时无法读取 · 重试' : 'Temporarily unavailable · Retry') :
        (zh ? '恢复故事' : 'Recover Story'));
      assert.deepEqual(result.primary, { control: retry ? 'reload-save' : 'camp-recovery', label: result.title, href: null });
      assert.equal(result.returnLine, '');
      assert.equal(result.suggestion, null);
    }
  });

  test(`${locale}: verified choices precede reward, pause, receipt and route`, () => {
    for (const [kind, en, cn] of [
      ['legacy', 'Continue legacy', '继续传承'], ['refit', 'Choose a refit', '选择整备'],
      ['letter', 'Read the letter', '阅读来信'], ['deploy', 'Deploy rewards', '部署奖励'],
      ['contract', 'Decide whether to sign', '决定签约'], ['reward', 'Claim rewards', '领取奖励'],
    ]) {
      const phase = { scene: 'reward', pending: kind === 'reward' ? null : { kind } };
      const result = campPriority({ ...leg, phase, paused: true });
      assert.equal(result.kind, 'pending');
      assert.equal(result.reason, kind);
      assert.equal(result.title, zh ? cn : en);
      assert.ok(result.detail.startsWith(place));
      assert.deepEqual(result.primary, { control: 'resume-story', label: result.title, href: null });
      assert.equal(result.suggestion, null);
    }
  });

  test(`${locale}: active and live pause share a destination, idle cannot retain pause`, () => {
    for (const paused of [true, false]) {
      const result = campPriority({ ...leg, paused });
      assert.equal(result.kind, paused ? 'paused' : 'active');
      assert.equal(result.title, (zh ? '继续 ' : 'Continue ') + place);
      assert.equal(result.primary.control, 'resume-story');
      assert.ok(result.detail.includes(zh ? '战斗' : 'Fight'));
      assert.equal(result.detail.includes(zh ? '已暂停' : 'Paused'), paused);
    }
    const ready = idle({ locale, paused: true, receipt: lastReturn, next });
    assert.equal(ready.kind, 'idle');
    assert.deepEqual(ready.primary, { control: 'camp-portal', label: zh ? '选择下一程' : 'Choose a route', href: '#portal/chronicle' });
    assert.deepEqual(ready.suggestion, next);
    assert.equal(idle({ locale }).returnLine, '');
    const empty = campPriority({ identity: 'no-traveler', locale });
    assert.equal(empty.kind, 'empty');
    assert.deepEqual(empty.primary, { control: 'start-story', label: zh ? '开始故事' : 'Start Story', href: '#start' });
    assert.equal(empty.suggestion, null);
  });

  test(`${locale}: legacy scenes and missing numbers never invent depth or row`, () => {
    const location = { floor: 'tower:21', row: 0 };
    const result = campPriority({ ...leg, location, phase: { scene: 'shop' } });
    assert.equal(result.title, zh ? '继续 商店' : 'Continue Shop');
    assert.equal(result.detail, jobLabel);
    assert.equal(campPriority({ ...leg, location: null, phase: { scene: 'unknown' } }).title,
      zh ? '继续上次冒险' : 'Continue adventure');
    assert.equal(campPriority({ ...leg, location: { floor: 22, row: -1 } }).title,
      zh ? '继续 F22 · 战士' : 'Continue F22 · Warrior');
    assert.equal(campPriority({ ...leg, phase: { scene: 'event' } }).detail, zh ? '事件' : 'Event');
  });

  test(`${locale}: victory, unknown spoils, defeat and minigame facts`, () => {
    const receipt = { lastReturn, keptNames: { 'leg:1': zh ? '盾牌' : 'Shield' } };
    assert.equal(idle({ locale, receipt }).returnLine, zh ?
      '上次带回 · 决斗胜利 · 本金 15G · 净带回 32G · 留物 盾牌、1 件 · 救助后生命 24' :
      'Last return · Duel won · Principal 15G · Net earned 32G · Kept Shield, 1 item · HP after aid 24');
    const loss = { reason: 'defeat', principalReturned: 9, earnedReturned: 0, keptIds: [], hpAfterAid: 12,
      minigameReceipt: { gameId: 'forge-overheat/1', outcome: 'forfeit', temperature: 5, gold: 0 } };
    const line = idle({ locale, receipt: loss }).returnLine;
    assert.ok(line.startsWith(zh ? '上次带回 · 战败 · 本金 9G · 净带回 0G · 留物 0 件' :
      'Last return · Defeat · Principal 9G · Net earned 0G · Kept 0 items'));
    assert.match(line, /5°/);
  });

  test(`${locale}: sandbox focus requires matching run and revision and never funds Story`, () => {
    const requestedReturn = parsePortalHash('#camp/return/run_1/7').requestedReturn;
    const customReceipt = { ...requestedReturn, scene: { kind: 'result', result: 'defeat', r: 3 }, treasury: 999 };
    for (const changes of [{}, { runId: 'other' }, { revision: 8 }]) {
      const receipt = projectReturnsView({ requestedReturn, customReceipt: { ...customReceipt, ...changes }, locale });
      const result = idle({ locale, receipt: { ...receipt, lastReturn }, tracks: quotes(base), next });
      if (Object.keys(changes).length) {
        assert.ok(receipt.notice);
        assert.equal(result.returnLine, receipt.notice);
      } else {
        assert.ok(result.returnLine.startsWith(zh ? '沙盘结果 · 故事未改变' : 'Sandbox result · Story unchanged'));
        assert.equal(campPriority({ identity: 'no-traveler', receipt, locale }).returnLine, result.returnLine);
      }
      assert.deepEqual(result.suggestion, next);
    }
  });
}

test('real Arc camp selects the cheapest permitted track without modifying quotes or state', () => {
  const state = createArc({ ...campaignCase('quick').init, start: 'camp' });
  const { base } = arcTower(state);
  const { choices } = arcPublic(state);
  const tracks = quotes(base).map(q => ({ ...q, choice: choices.find(c => c.key === `upgrade-track/${q.trackId}/-`) }));
  const input = { identity: 'ready', locale: 'zh', tracks, treasury: base.treasury };
  const original = structuredClone(input);
  assert.deepEqual(campPriority(input).suggestion, {
    kind: 'upgrade', buildingId: 'hearth-infirmary', trackId: 'cauldron', cost: 40,
    before: '+0 生命', after: '+4 生命', remainingTreasury: 59, shortfall: 0,
    label: '查看药锅升级 · 40G', detail: '+0 生命 → +4 生命 · 余款 59G',
  });
  assert.deepEqual(input, original);
  const tonic = tracks.find(q => q.trackId === 'cauldron');
  for (const choice of [null, undefined, tracks[0].choice, { ...tonic.choice, enabled: false }]) {
    assert.deepEqual(idle({ treasury: 99, tracks: [{ ...tonic, choice }], next }).suggestion, next);
  }
});

test('native quotes preserve order for equal prices, including equal positive gaps', () => {
  for (const treasury of [60, 59]) {
    const tracks = quotes({ ...base, treasury }).filter(q => q.cost === 60);
    const result = idle({ treasury, tracks }).suggestion;
    assert.equal(result.trackId, 'instruction');
    assert.equal(result.kind, treasury === 60 ? 'upgrade' : 'shortfall');
    assert.equal(result.shortfall, 60 - treasury);
    assert.equal(result.remainingTreasury, treasury === 60 ? 0 : null);
    assert.equal(result.before, 'C');
    assert.equal(result.after, 'C/+ · U');
  }
});

test('only genuine insufficient gold yields a gap, and the smallest wins', () => {
  const treasury = 36;
  const tracks = quotes({ ...base, treasury });
  const gap = idle({ treasury, tracks }).suggestion;
  assert.equal(gap.trackId, 'cauldron');
  assert.equal(gap.detail, '+0 HP → +4 HP · 4G short');
  const choice = { key: 'upgrade-track/cauldron/-', enabled: false, cost: { gold: 40 }, reasonKey: 'notEnoughGold' };
  const quote = tracks.find(q => q.trackId === 'cauldron');
  assert.deepEqual(idle({ treasury, tracks: [{ ...quote, choice }] }).suggestion, gap);
  for (const locked of [{ ...quote, choice: { ...choice, reasonKey: 'wrongScene' } },
    { ...quote, reasonKey: 'locked' }, { ...quote, cost: 36 }]) {
    assert.deepEqual(idle({ treasury, tracks: [locked], next }).suggestion, next);
  }
});

test('maxed tracks, missing or stale treasury fall back to a reachable goal or review', () => {
  const maxed = Object.fromEntries(Object.keys(base.tracks).map(id => [id, 3]));
  const goal = { kind: 'goal', label: 'Choose a route', detail: 'F22' };
  assert.deepEqual(idle({ treasury: 99, tracks: quotes({ ...base, tracks: maxed }), next: goal }).suggestion, goal);
  for (const treasury of [undefined, null, -1, NaN, 100]) {
    assert.deepEqual(idle({ treasury, tracks: quotes(base), next }).suggestion, next);
  }
});
