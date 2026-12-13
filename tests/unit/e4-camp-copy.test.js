import assert from 'node:assert/strict';
import test from 'node:test';
import { CAMP_TAVERN_TABLE_COUNT, campPriority } from '../../src/ui/camp-priority.js';
import { TAVERN_TABLES } from '../../src/worlds/tavern-tables.js';
import { CAMP_STATES, SCENE_KEYS, campCases } from '../fixtures/e4-camp-cases.mjs';

test('camp badge is projected from the signed Tavern registry, not imported wholesale', () => {
  assert.equal(CAMP_TAVERN_TABLE_COUNT, 3);
  assert.equal(CAMP_TAVERN_TABLE_COUNT, TAVERN_TABLES.length);
});

// camp-priority keeps its scene table private; these literals are the signed labels.
for (const locale of ['en', 'zh-CN']) {
  const zh = locale === 'zh-CN';
  const sceneLabels = {
    fight: ['Fight', '战斗'], shop: ['Shop', '商店'], event: ['Event', '事件'],
    rest: ['Campfire', '篝火'], map: ['Map', '地图'],
  };
  const cases = campCases(locale);
  const { base } = cases;
  const place = zh ? 'F21 · 战士 · 第 3 行' : 'F21 · Warrior · Row 3';
  const expectPrimary = (result, control, href) => {
    assert.equal(result.primary.control, control);
    assert.equal(result.primary.href, href);
    assert.equal(result.primary.label, result.title);
  };

  test(`${locale}: six states resolve in order with their exact primary controls`, () => {
    assert.deepEqual(CAMP_STATES.filter(state => state in cases), CAMP_STATES, 'fixture covers every state');
    const [unavailable, conflict, corrupt] = cases.recovery;
    assert.equal(campPriority(unavailable).kind, 'recovery');
    assert.equal(campPriority(unavailable).reason, 'unavailable');
    assert.equal(campPriority(conflict).reason, 'conflict');
    assert.equal(campPriority(corrupt).reason, 'recovery');
    for (const input of cases.recovery) {
      const result = campPriority(input);
      assert.equal(result.kind, 'recovery');
      assert.equal(result.title, input.unavailable || input.identity === 'conflict' ?
        (zh ? '暂时无法读取 · 重试' : 'Temporarily unavailable · Retry') : (zh ? '恢复故事' : 'Recover Story'));
      expectPrimary(result, input.unavailable || input.identity === 'conflict' ? 'reload-save' : 'camp-recovery', null);
      assert.equal(result.detail, '');
      assert.equal(result.returnLine, '');
      assert.equal(result.suggestion, null);
    }
    const empty = campPriority(cases.empty);
    assert.equal(empty.kind, 'empty');
    assert.equal(empty.title, zh ? '开始故事' : 'Start Story');
    expectPrimary(empty, 'start-story', '#start');
    assert.equal(empty.suggestion, null);
    assert.ok(!/resume-story|continue/i.test(JSON.stringify(empty)), 'no continue action');
  });

  test(`${locale}: pending kinds and reward claim precede pause, receipt and routes`, () => {
    const expected = [['legacy', 'Continue legacy', '继续传承'], ['refit', 'Choose a refit', '选择整备'],
      ['letter', 'Read the letter', '阅读来信'], ['deploy', 'Deploy rewards', '部署奖励'],
      ['contract', 'Decide whether to sign', '决定签约']];
    for (const [index, [kind, en, cn]] of expected.entries()) {
      const result = campPriority(cases.pending[index]);
      assert.equal(result.kind, 'pending');
      assert.equal(result.reason, kind);
      assert.equal(result.title, zh ? cn : en);
      assert.equal(result.detail, place + (zh ? ' · 战斗' : ' · Fight'));
      expectPrimary(result, 'resume-story', null);
      assert.equal(result.returnLine, '');
      assert.equal(result.suggestion, null, 'no auto-claim, read or refit');
    }
    const reward = campPriority(cases.pending.at(-1));
    assert.equal(reward.reason, 'reward');
    assert.equal(reward.title, zh ? '领取奖励' : 'Claim rewards');
    assert.equal(reward.detail, place + (zh ? ' · 奖励' : ' · Rewards'));
    expectPrimary(reward, 'resume-story', null);
  });

  test(`${locale}: pause and in-flight share a real location and invent no F21 or Row 0`, () => {
    for (const [state, paused] of [['paused', true], ['active', false]]) {
      const result = campPriority(cases[state]);
      assert.equal(result.kind, state);
      assert.equal(result.title, (zh ? '继续 ' : 'Continue ') + place);
      assert.equal(result.primary.control, 'resume-story');
      assert.equal(result.primary.href, null);
      assert.equal(result.detail, paused ? (zh ? '已暂停 · 战斗' : 'Paused · Fight') : (zh ? '战斗' : 'Fight'));
      assert.equal(result.reason, null);
    }
    const [depthId, missing, noRow] = cases.noFake.map(input => campPriority(input));
    assert.deepEqual([depthId.title, depthId.detail], [zh ? '继续 商店' : 'Continue Shop', zh ? '战士' : 'Warrior']);
    assert.deepEqual([missing.title, missing.detail], [zh ? '继续上次冒险' : 'Continue adventure', zh ? '战士' : 'Warrior']);
    assert.deepEqual([noRow.title, noRow.detail], [zh ? '继续 F22 · 战士' : 'Continue F22 · Warrior', zh ? '事件' : 'Event']);
    for (const result of [depthId, missing, noRow]) assert.ok(!/F0|Row 0|第 0 行/.test(`${result.title} ${result.detail}`));
  });

  test(`${locale}: idle uses verified receipts plus one affordable or shortfall suggestion`, () => {
    const { upgrade, shortfall, maxed, fallback } = cases.idle;
    const ready = campPriority(upgrade);
    assert.equal(ready.kind, 'idle');
    assert.equal(ready.title, zh ? '选择下一程' : 'Choose a route');
    assert.equal(ready.detail, '');
    expectPrimary(ready, 'camp-portal', '#portal/chronicle');
    assert.equal(ready.returnLine, zh ?
      '上次带回 · 决斗胜利 · 本金 15G · 净带回 32G · 留物 盾牌 · 救助后生命 24' :
      'Last return · Duel won · Principal 15G · Net earned 32G · Kept Shield · HP after aid 24');
    assert.deepEqual(ready.suggestion, {
      kind: 'upgrade', buildingId: 'hearth-infirmary', trackId: 'cauldron', cost: 40, shortfall: 0,
      before: zh ? '+0 生命' : '+0 HP', after: zh ? '+4 生命' : '+4 HP', remainingTreasury: 59,
      label: zh ? '查看药锅升级 · 40G' : 'View Tonic Cauldron upgrade · 40G',
      detail: zh ? '+0 生命 → +4 生命 · 余款 59G' : '+0 HP → +4 HP · 59G left',
    });
    assert.deepEqual(campPriority({ ...upgrade, tracks: [], next: cases.goal }).suggestion, cases.goal,
      'no quotes falls back');
    assert.equal(campPriority({ ...upgrade, receipt: undefined }).returnLine, '', 'no receipt invents no income');
    const gap = campPriority(shortfall).suggestion;
    assert.equal(gap.kind, 'shortfall');
    assert.equal(gap.trackId, 'cauldron');
    assert.equal(gap.shortfall, 4);
    assert.equal(gap.remainingTreasury, null);
    assert.equal(gap.detail, zh ? '+0 生命 → +4 生命 · 还差 4G' : '+0 HP → +4 HP · 4G short');
    assert.deepEqual(campPriority(maxed).suggestion, cases.goal);
    assert.deepEqual(campPriority(fallback).suggestion,
      { kind: 'goal', label: zh ? '查看可选路线' : 'Explore available routes', detail: '' });
    const planted = campPriority({ ...upgrade, treasury: undefined });
    assert.deepEqual(planted.suggestion, upgrade.next, 'no treasury yields no quote');
    for (const result of [ready, campPriority(shortfall), planted])
      assert.ok(!/camp-recovery|start-story/.test(result.primary.control), 'no quick restart');
  });

  test(`${locale}: phase keys stay inside the signed scene catalog and never reach the page raw`, () => {
    for (const scene of SCENE_KEYS) {
      const result = campPriority({ ...base, phase: { scene } });
      assert.equal(result.kind, 'active');
      assert.equal(result.detail, sceneLabels[scene][zh ? 1 : 0]);
      assert.ok(!JSON.stringify(result).includes(`"${scene}"`));
    }
    const raw = campPriority({ ...base, phase: { scene: 'not-a-scene' } });
    assert.equal(raw.detail, '', 'unknown scene shows no invented subtitle');
    assert.equal(raw.title, (zh ? '继续 ' : 'Continue ') + place);
  });
}
