import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createCustomRun, dispatchCustom } from '../../src/engine/custom-run.js';
import { createHamlet } from '../../src/engine/hamlet-run.js';
import { createTower, projectTowerBoundary } from '../../src/engine/tower-run.js';
import { createEra } from '../../src/engine/world-era.js';
import { HAMLET_BUILDINGS } from '../../src/worlds/hamlet-rules.js';
import { kilnRouteForStar } from '../../src/worlds/tower-catalog.js';
import { icon } from '../../src/ui/components/primitives.js';
import { campBuildingName, portalTranslator } from '../../src/ui/portal-copy.js';
import { CAMP_HREF, CUSTOM_HREF, PORTAL_HREFS, SANDBOX_HREF, WORLDS_HREF, campReturnHref, parsePortalHash,
  resolveCustomEntry, resolveWorldsEntry, resolveArcEntry, START_HREF } from '../../src/ui/portal-routes.js';
import { campBuildingSheetMarkup, campMarkup, portalMarkup, portalSubtitle, projectCampState,
  projectReturnsView, returnsSheetMarkup } from '../../src/ui/portal-view.js';

const tower = createTower();
const hamlet = createHamlet();
const customRun = createCustomRun({ runId: 'r1' });
const terminal = dispatchCustom(customRun, ['abandon']);
const returned = Object.freeze({ runId: terminal.runId, revision: terminal.revision });
const lastReturn = Object.freeze({ reason: 'recall', principalReturned: 7, earnedReturned: 12, keptIds: ['card-1'], hpAfterAid: 68 });
const storyState = Object.freeze({ ...tower, lastReturn });
const defaultRoute = { kind: 'default' };

test('canonical links select only views and keep both deployment prefixes', () => {
  assert.equal(SANDBOX_HREF, './custom.html#sandbox');
  assert.deepEqual(PORTAL_HREFS, { chronicle: './worlds.html#portal/chronicle', echo: './worlds.html#portal/echo' });
  const paths = [WORLDS_HREF, CUSTOM_HREF, CAMP_HREF, campReturnHref('r1', 0), ...Object.values(PORTAL_HREFS), SANDBOX_HREF];
  for (const prefix of ['/', '/sgstory/']) {
    for (const from of ['index.html', 'worlds.html', 'custom.html']) {
      for (const [i, path] of paths.entries()) {
        const url = new URL(path, `https://example.test${prefix}${from}`);
        assert.equal(url.href, `https://example.test${prefix}${path.slice(2)}`);
        const expected = [defaultRoute, defaultRoute, { kind: 'camp' },
          { kind: 'camp', requestedReturn: { runId: 'r1', revision: 0 } },
          ...['chronicle', 'echo'].map(section => ({ kind: 'portal', section })), { kind: 'sandbox' }];
        assert.deepEqual(parsePortalHash(url.hash), expected[i]);
      }
    }
  }
  assert.deepEqual(parsePortalHash('#portal/custom'), { kind: 'sandbox' });
  assert.deepEqual(parsePortalHash(`#camp/return/R_1-x/${Number.MAX_SAFE_INTEGER}`),
    { kind: 'camp', requestedReturn: { runId: 'R_1-x', revision: Number.MAX_SAFE_INTEGER } });
});

test('malformed and command-like fragments are rejected, not salvaged', () => {
  for (const fragment of [undefined, null, {}, 0, '', '#', 'camp', '#Camp', '#camp/', '#camp?start=1',
    '#sandbox/', '#sandbox/extra', '#sandbox?start=1', '#Sandbox', '#sandbox\n', '#%73andbox',
    '#portal', '#portal/start', '#portal/custom?buy=1', '#portal/custom/extra', '#portal/echo/buy', '#portal/chronicle/recall', '#portal/chronicle\n',
    '#camp/abandon', '#camp/replace', '#camp/return/../evil', '#camp/return/%2e%2e/1', '#camp/return/r%2f1/0',
    '#camp/return/r1/1/extra', '#camp/return//1', '#camp/return/r1', '#camp/return/r1/-1', '#camp/return/r1/1.5',
    '#camp/return/r1/00', '#camp/return/r1/1e2', '#camp/return/r1/+1', '#camp/return/r1/9007199254740992',
    '#camp/return/r1/1?outcome=victory-duel&gold=999', '#camp/return/r1/1\r']) {
    assert.deepEqual(parsePortalHash(fragment), defaultRoute, JSON.stringify(fragment));
  }
  for (const runId of ['', '..', '.', 'r/1', 'r%31', 'r 1', 'r1\n', 'r1#', 'r1?x', '跑', undefined, 1]) {
    assert.equal(campReturnHref(runId, 1), null, JSON.stringify(runId));
  }
  for (const revision of [-1, 1.1, Infinity, NaN, '1', null, undefined, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(campReturnHref('r1', revision), null);
  }
});

test('Worlds entry: bare refresh resumes an expedition; explicit camp visits never recall it', () => {
  const cases = [
    [{}, 'no-traveler'], [{ hasStory: true }, 'ready'], [{ hasStory: true, storyAway: true }, 'away'],
    [{ hasStory: true, legacyBridge: true }, 'away'], [{ storyRecovery: true }, 'recovery'],
    [{ hasStory: true, storyAway: true, legacyBridge: true, storyRecovery: true }, 'recovery'],
  ];
  for (const [facts, identity] of cases) {
    const camp = { kind: 'camp', identity };
    for (const hash of ['', '#sandbox', '#portal/custom', '#camp/abandon', '#unknown', undefined]) {
      assert.deepEqual(resolveWorldsEntry(Object.freeze({ hash, ...facts })), identity === 'away' ? { kind: 'resume-story' } : camp);
    }
    assert.deepEqual(resolveWorldsEntry({ hash: '#camp', ...facts }), camp);
    assert.deepEqual(resolveWorldsEntry({ hash: '#camp/return/r1/1', ...facts }), { ...camp, requestedReturn: returned });
    for (const section of ['chronicle', 'echo']) {
      assert.deepEqual(resolveWorldsEntry({ hash: `#portal/${section}`, ...facts }), { kind: 'portal', section, identity });
    }
  }
});

test('Custom entry: explicit Sandbox is always setup or recovery, defaults resume, recover or direct to a receipt', () => {
  for (const [customStatus, panel, bare] of [
    ['empty', 'setup'], ['active', 'resume', { kind: 'resume-custom' }],
    ['terminal', 'setup', { kind: 'redirect', href: './worlds.html#camp/return/r1/1' }], ['corrupt', 'recovery'],
  ]) {
    const sandbox = { kind: 'sandbox', panel };
    for (const hash of ['#sandbox', '#portal/custom']) {
      assert.deepEqual(resolveCustomEntry(Object.freeze({ customStatus, ...returned, hash })), sandbox);
    }
    for (const hash of [undefined, '', '#camp', '#portal/chronicle', '#camp/return/r2/50',
      '#sandbox/extra', '#sandbox?start=1', '#Sandbox', '#portal/custom?start=1']) {
      assert.deepEqual(resolveCustomEntry({ customStatus, ...returned, hash }), bare ?? sandbox);
    }
  }
  const recovery = { kind: 'sandbox', panel: 'recovery' };
  assert.deepEqual(resolveCustomEntry({ customStatus: 'terminal' }), recovery);
  assert.deepEqual(resolveCustomEntry({ customStatus: 'terminal', runId: '..', revision: 1 }), recovery);
});

test('Camp capabilities are locked outside safe Story bases without blocking Custom', () => {
  for (const [facts, identity] of [
    [{ storyState: tower }, 'ready'], [{ storyState: hamlet }, 'ready'], [{}, 'no-traveler'],
    [{ storyState: { ...tower, activeLeg: { scene: { kind: 'combat' } } }, storyAway: false }, 'away'],
    [{ storyState: hamlet, legacyBridge: true }, 'away'],
    ...['bridge', 'bridge4', 'bridge5', 'bridge6'].map(mode => [{ storyState: { ...hamlet, mode } }, 'away']),
    [{ storyRecovery: true }, 'recovery'], [{ storyState: tower, legacyBridge: true, storyRecovery: true }, 'recovery'],
  ]) {
    const camp = projectCampState(facts);
    assert.equal(camp.identity, identity);
    assert.equal(camp.canOpenCustom, true);
    assert.equal(camp.canInspectBuildings, true);
    assert.equal(camp.canResumeStory, identity === 'away');
    assert.equal(camp.canRegisterTraveler, identity === 'no-traveler');
    assert.equal(camp.canOpenVault, ['ready', 'no-traveler'].includes(identity));
    for (const key of ['canUpgrade', 'canAid', 'canSalvage', 'canEmbarkStory']) assert.equal(camp[key], identity === 'ready', key);
    const { hp, maxHP, treasury } = tower.base;
    assert.deepEqual(camp.stats, identity === 'ready' ? { hp, maxHP, treasury } : null);
  }
});

test('Portal subtitle reads only Story, with recovery, away and open commissions taking priority', () => {
  assert.equal(portalSubtitle(null, 'en'), 'Choose your first expedition');
  assert.equal(portalSubtitle(null, 'zh'), '选择你的第一趟远征');
  assert.equal(portalSubtitle(null, 'zh', { storyRecovery: true }), '无法读取故事存档');
  assert.equal(portalSubtitle({ ...tower, activeLeg: {}, openCommission: {} }, 'en'), 'Your Story traveler is away');
  assert.equal(portalSubtitle({ mode: 'bridge6', v6: hamlet }, 'zh-CN'), '故事仍在楼上');
  assert.equal(portalSubtitle({ ...tower, openCommission: {} }, 'en'), 'Resume open commission');
  assert.equal(portalSubtitle(tower, 'en'), 'Chronicle open through F21');
  const expanded = { ...tower, unlockedDepths: ['tower:24', 'tower:21', 'side:marsh', 'tower:30'], epilogueRouteId: 'kiln:epilogue0',
    get customReceipt() { assert.fail('camp subtitle read Custom'); } };
  assert.equal(portalSubtitle(expanded, 'zh-CN'), '正史已开放至 F24');
  assert.equal(portalSubtitle({ ...tower, unlockedDepths: ['tower:29'] }, 'en'), 'Chronicle open through F29');
  assert.match(campMarkup({ storyState: tower, get customReceipt() { assert.fail('ordinary Camp read Custom'); } }), /F21/);
});

test('Unwrapped legacy saves without a base visit Camp; safe Hamlet saves use their old route names', () => {
  const era = createEra();
  const camp = projectCampState({ storyState: era });
  assert.equal(camp.identity, 'away');
  assert.equal(camp.stats, null);
  assert.equal(camp.canOpenCustom, true);
  for (const key of ['canOpenVault', 'canUpgrade', 'canAid', 'canSalvage', 'canEmbarkStory']) assert.equal(camp[key], false, key);
  assert.equal(portalSubtitle(era, 'zh-CN'), '故事仍在楼上');
  const markup = campMarkup({ storyState: era });
  assert.match(markup, /data-portal-camp="away"/);
  assert.match(markup, /<header[^>]*>.*Your Story traveler is away.*<\/header>/s);
  assert.match(markup, /<small>Your Story traveler is away<\/small>/);
  assert.doesNotMatch(markup, /Story save could not be read|99G|class="health"/);

  assert.equal(projectCampState({ storyState: hamlet }).identity, 'ready');
  assert.equal(portalSubtitle(hamlet, 'en'), 'Cinder Kiln');
  const kilnCleared = { ...hamlet, chronicleLedger: { ...hamlet.chronicleLedger, cleared: { kiln: true, marsh: false } } };
  assert.equal(projectCampState({ storyState: kilnCleared }).identity, 'ready');
  assert.equal(portalSubtitle(kilnCleared, 'en'), 'Glass Marsh');
  assert.equal(portalSubtitle(kilnCleared, 'zh-CN'), '碎晶沼泽');
  assert.equal(portalSubtitle({ ...kilnCleared, scene: { world: 'kiln' } }, 'en'), 'Cinder Kiln');
});

test('Carried Kiln routes keep their title until Act I clears, then show the deepest Chronicle floor', () => {
  const legacy = projectTowerBoundary({ ...hamlet, stars: { ...hamlet.stars, kiln: 2 } });
  assert.equal(legacy.kilnMode, 'legacy-era');
  assert.equal(legacy.act1Complete, false);
  assert.equal(portalSubtitle(legacy, 'en'), kilnRouteForStar(2).title.en);
  assert.equal(portalSubtitle(legacy, 'zh-CN'), kilnRouteForStar(2).title['zh-CN']);

  const carried = projectTowerBoundary({ ...hamlet, stars: { ...hamlet.stars, kiln: 0 },
    chronicleLedger: { ...hamlet.chronicleLedger, cleared: { kiln: true, marsh: false } } });
  assert.equal(carried.act1Complete, true);
  assert.equal(portalSubtitle(carried, 'en'), 'Chronicle open through F24');
  const later = { ...carried, unlockedDepths: [...carried.unlockedDepths, 'tower:27'] };
  assert.equal(portalSubtitle(later, 'en'), 'Chronicle open through F27');
  assert.equal(portalSubtitle(later, 'zh-CN'), '正史已开放至 F27');
  const legacyOnly = { ...carried, unlockedDepths: ['tower:21', 'side:marsh'] };
  assert.equal(portalSubtitle(legacyOnly, 'en'), kilnRouteForStar(0).title.en);
});

test('Returns groups Story economy and current Custom terminal slot without merging them', () => {
  const opts = Object.freeze({ storyState, customReceipt: terminal, requestedReturn: returned, locale: 'en' });
  assert.deepEqual(projectReturnsView(opts), {
    story: { title: 'Last return', detail: '7G principal · 12G rewards · 1 kept · 68 HP' },
    custom: { title: 'Custom: Abandoned', detail: 'Row 1/11 · Camp unchanged' }, focused: true, notice: '', empty: '',
  });
  const sheet = returnsSheetMarkup(opts);
  assert.equal(sheet.title, 'Returns');
  assert.match(sheet.body, /data-returns-group="story"[\s\S]*data-returns-group="custom" data-return-highlight/);
  assert.doesNotMatch(sheet.body, /Vault|99G|deposit/i);
  assert.equal(projectReturnsView({ customReceipt: terminal }).custom.title, 'Custom: Abandoned');
  assert.equal(projectReturnsView({ customReceipt: terminal }).focused, false);
  assert.equal(projectReturnsView({ customReceipt: customRun }).empty, 'No returns yet');
  assert.match(returnsSheetMarkup({ locale: 'zh-CN' }).body, /暂无归来记录/);
});

test('Returns checks exact identity, revision and terminal scene before displaying any Custom row', () => {
  for (const [run, request] of [[{ ...terminal, runId: 'r2' }, returned], [{ ...terminal, revision: 2 }, returned],
    [terminal, { ...returned, revision: '1' }], [undefined, returned], [null, returned],
    [{ ...customRun, revision: returned.revision }, returned], [terminal, {}]]) {
    for (const locale of ['en', 'zh-CN']) {
      const options = { customReceipt: run, requestedReturn: request, storyState, locale };
      const vm = projectReturnsView(options);
      assert.equal(vm.custom, null);
      assert.equal(vm.focused, true);
      assert.equal(vm.empty, '');
      assert.equal(vm.notice, locale === 'en' ? 'This Custom record has been replaced.' : '该自定义记录已更换。');
      assert.ok(vm.story);
      assert.match(returnsSheetMarkup(options).body, /data-return-highlight/);
    }
  }
  for (const [result, en, zh] of [
    ['victory-duel', 'Duel victory', '决斗胜利'], ['victory-deliver', 'Delivery victory', '交货胜利'],
    ['defeat', 'Defeated', '战败'], ['abandoned', 'Abandoned', '已放弃'],
    ['withdrawn', 'Withdrawn: combat input limit', '已撤退：达到战斗操作上限'],
  ]) {
    const args = { customReceipt: { ...terminal, scene: { kind: 'result', result, r: 4 } },
      requestedReturn: { ...returned, outcome: 'fake victory', gold: 9999 } };
    assert.deepEqual(projectReturnsView(args).custom, { title: `Custom: ${en}`, detail: 'Row 4/11 · Camp unchanged' });
    assert.deepEqual(projectReturnsView({ ...args, locale: 'zh' }).custom, { title: `自定义：${zh}`, detail: '第 4/11 站 · 营地资产未变' });
    assert.doesNotMatch(returnsSheetMarkup(args).body, /Vault|deposit|fake victory|9999/);
  }
});

test('Locked bilingual copy matches every spec row verbatim', () => {
  const rows = [
    [t => t('camp'), 'Ashen Crossroads · F20', '灰烬十字口 · F20'],
    [t => [t('portal'), t('returnToCamp')], 'Portal / Return to F20', '传送门／返回 F20'],
    [t => [t('towerNav'), t('echoNav')].join(' · '), 'Tower · Echo', '高塔 · 委托'],
    [t => [t('sandbox'), t('sandboxSubtitle')], 'Sandbox / Custom & Card Lab', '远征沙盘／自定义 · 试验场'],
    [t => [t('chronicleTitle'), t('echoTitle'), t('customTitle')], 'Chronicle Tower / Supply Echo / Custom Expedition', '正史高塔／回声委托／自定义远征'],
    [t => t('chronicleOpen', '{n}'), 'Chronicle open through F{n}', '正史已开放至 F{n}'],
    [t => t('firstExpedition'), 'Choose your first expedition', '选择你的第一趟远征'],
    [t => `${t('noTraveler')} · ${t('registerTraveler')}`, 'No Story traveler yet · Register traveler', '尚未登记故事旅人 · 登记旅人'],
    [t => t('away'), 'Your Story traveler is away. Resume Story to recall and use the camp.', '故事旅人仍在楼上。继续故事并传回后，即可使用营地。'],
    [t => [t('resumeStory'), t('suspendStory'), t('recallStory')], 'Resume Story / Suspend and visit camp / Recall to F20', '继续故事／暂存并查看营地／传回 F20'],
    [t => t('chronicleIntro'), 'Enter with your Story loadout. Your choices advance the Chronicle.', '携故事行囊出发。你的选择会推进正史。'],
    [t => t('echoIntro'), 'Use your Story loadout. Bring spoils back under camp rules; the Chronicle does not change.', '携故事行囊出发。按营地规则带回战利品，不改变正史。'],
    [t => t('resumeEcho'), 'Resume open commission', '继续未完委托'],
    [t => t('customIntro'), 'A standalone 11-row run. Camp gold, gear and story progress do not change.', '独立的 11 站远征，不改变营地金币、装备或正史进度。'],
    [t => t('savedExpedition', '{hero}', '{r}'), 'Saved expedition: {hero} · Row {r}/11', '已存远征：{hero} · 第 {r}/11 站'],
    [t => [t('resumeExpedition'), t('configureExpedition'), t('startExpedition')], 'Resume expedition / Configure a new expedition / Start expedition', '继续远征／配置新远征／开始远征'],
    [t => [t('hero'), t('seed'), t('floorPacks')], 'Hero / Seed (optional) / Floor Packs', '旅人／种子（选填）／楼层卡包'],
    [t => [t('availableCards'), t('runSize')], 'Available cards / This run: 11 rows, 2 event visits, 1 endpoint', '可用牌池／本局：11 站、2 次事件、1 处终点'],
    [t => t('replaceCustom'), 'Replace the Custom save? This cannot be undone. Your Story save is unchanged.', '替换自定义存档？此操作无法撤销，不影响故事存档。'],
    [t => [t('suspendCustom'), t('abandonCustom')], 'Suspend and return to F20 / Abandon and return to F20', '暂存并返回 F20／放弃并返回 F20'],
    [t => t('abandonPrompt'), 'End this expedition and return to camp? You cannot resume it. Nothing enters the Vault.', '结束本次远征并返回营地？此局将无法继续，不会有物品入库。'],
    [t => [t('keepPlaying'), t('confirmAbandon')], 'Keep playing / Confirm abandon', '继续游玩／确认放弃'],
    [t => [t('vault'), t('returns'), t('noReturns')], 'Vault / Returns / No returns yet', '仓库／归来记录／暂无归来记录'],
    [t => [t('customReturn', t('victory-duel')), t('victory-deliver'), t('defeat'), t('abandoned'), t('withdrawn')],
      'Custom: Duel victory / Delivery victory / Defeated / Abandoned / Withdrawn: combat input limit', '自定义：决斗胜利／交货胜利／战败／已放弃／已撤退：达到战斗操作上限'],
    [t => t('unchangedRow', '{r}'), 'Row {r}/11 · Camp unchanged', '第 {r}/11 站 · 营地资产未变'],
    [t => t('replacedReturn'), 'This Custom record has been replaced.', '该自定义记录已更换。'],
  ];
  for (const [read, en, zh] of rows) {
    for (const [locale, expected, delimiter] of [['en', en, ' / '], ['zh', zh, '／'], ['zh-CN', zh, '／']]) {
      const actual = read(portalTranslator(locale));
      assert.equal(Array.isArray(actual) ? actual.join(delimiter) : actual, expected);
    }
  }
});

test('Building display names do not alter Hamlet rules', async () => {
  for (const building of HAMLET_BUILDINGS) {
    for (const ref of [building, building.id]) {
      assert.equal(campBuildingName(ref, 'en'), building.name.en);
      assert.equal(campBuildingName(ref, 'zh-CN'), building.id === 'hearth-infirmary' ? '炉火医舍' : building.name['zh-CN']);
    }
  }
  assert.equal(campBuildingName('relic-vault', 'zh'), '器物库');
  const rules = await readFile(new URL('../../src/worlds/hamlet-rules.js', import.meta.url));
  assert.equal(createHash('sha1').update(`blob ${rules.length}\0`).update(rules).digest('hex'),
    '3358321014eb8c1400147d0391f15da01513e7a5');
});

test('Camp markup has the fixed DOM order, correct icons, real stats and no competing embark or aid', () => {
  const html = campMarkup({ storyState, locale: 'zh-CN', customReceipt: terminal, requestedReturn: returned });
  assert.match(html, /<header class="hud hamlet-hud">[\s\S]*<\/header>\s*<main[^>]*>\s*<h1>灰烬十字口 · F20<\/h1>\s*<div class="camp-entrances">[\s\S]*<\/div>\s*<div class="camp-utility">\s*<button type="button" data-control="camp-outfitter"[\s\S]*?<\/button>\s*<a class="camp-tavern" data-control="camp-tavern" href="\.\/tavern\.html">[\s\S]*?<\/a><\/div>\s*<div class="hamlet-buildings">[\s\S]*<aside class="camp-status"[^>]*>自定义：已放弃 · 第 1\/11 站 · 营地资产未变<\/aside>\s*<\/main>\s*<footer class="camp-footer">/);
  for (const [locale, portal, subtitle, sandbox, lab] of [
    ['en', 'Portal', 'Chronicle open through F21', 'Sandbox', 'Custom &amp; Card Lab'],
    ['zh-CN', '传送门', '正史已开放至 F21', '远征沙盘', '自定义 · 试验场'],
  ]) {
    const camp = campMarkup({ storyState, locale, get customReceipt() { assert.fail('ordinary Camp read Custom'); } });
    const entrances = camp.match(/<div class="camp-entrances">([\s\S]*?)<\/div>/)[1];
    assert.ok(entrances.includes(`<button type="button" class="camp-portal" data-control="camp-portal">${icon('portal')}`));
    assert.ok(entrances.includes(`<strong>${portal}</strong><small>${subtitle}</small></button>`));
    assert.ok(entrances.includes(`<a class="camp-sandbox" href="./custom.html#sandbox" data-control="camp-sandbox">${icon('star-orbit')}`));
    assert.ok(entrances.includes(`<strong>${sandbox}</strong><small>${lab}</small></a>`));
    assert.ok(entrances.indexOf('camp-portal') < entrances.indexOf('camp-sandbox'));
  }
  assert.ok(html.includes(`data-control="hamlet-building-waystone-depot" class="hamlet-building" aria-haspopup="dialog">${icon('treasure')}`));
  assert.equal(html.match(/data-control="hamlet-building-/g)?.length, 4);
  assert.ok(html.includes(`data-control="camp-outfitter" class="camp-outfitter" aria-haspopup="dialog">${icon('pendant')}`));
  assert.match(html, /旅装小屋<\/strong><small>形象与职业/);
  assert.match(campMarkup({ storyState, persona: 'female', jobId: 'rogue' }), /data-outfitter-job="rogue">Female · Rogue/);
  for (const facts of [{}, { storyState, storyRecovery: true }]) {
    assert.match(campMarkup({ ...facts, persona: 'female', jobId: 'rogue', locale: 'zh-CN' }), /data-outfitter-job="">女旅人/);
  }
  assert.match(html, /炉火医舍/);
  assert.match(html, /库金 <b>99G<\/b>/);
  assert.ok(html.includes(`♥ ${tower.base.hp}/${tower.base.maxHP}`));
  assert.match(html, /data-control="settings" aria-haspopup="dialog" aria-label="设置"/);
  assert.match(html, /<footer class="camp-footer">.*仓库.*归来记录/);
  assert.doesNotMatch(html, /hamlet-embark|hamlet-aid|炉边医舍/);
  assert.match(campMarkup({ storyState }), /class="camp-status"[^>]*>Last return/);
  assert.match(campMarkup({ requestedReturn: returned }), /This Custom record has been replaced\./);
});

test('Camp visitor, recovery and building inspection expose only the appropriate controls', () => {
  for (const [locale, label] of [['en', 'No Story traveler yet'], ['zh-CN', '尚未登记旅人']]) {
    const empty = campMarkup({ locale });
    assert.ok(empty.includes(label));
    assert.doesNotMatch(empty, /99G|class="health"|hamlet-embark/);
    assert.equal(empty.match(/data-control="hamlet-building-/g)?.length, 4);
  }
  const away = campMarkup({ storyState, legacyBridge: true });
  assert.match(away, /Your Story traveler is away\. Resume Story to recall and use the camp\./);
  assert.match(away, /data-control="resume-story">Resume Story/);
  assert.doesNotMatch(away, /99G|class="health"|hamlet-vault|hamlet-embark/);
  assert.match(campMarkup({ storyRecovery: true }), /cannot|could not be read/);
  assert.doesNotMatch(campMarkup({ storyRecovery: true }), /No Story traveler yet|Register traveler/);
  const upgrades = '<button>Upgrade</button>';
  const training = campBuildingSheetMarkup({ buildingId: 'training-hall', storyState, upgrades });
  assert.match(training.body, /Upgrade/);
  assert.doesNotMatch(training.body, /traveler-job|camp-outfitter/);
  assert.equal(campBuildingSheetMarkup({ buildingId: 'outfitter' }), null);
  const info = campBuildingSheetMarkup({ buildingId: 'hearth-infirmary', upgrades, locale: 'zh-CN' });
  assert.equal(info.title, '炉火医舍');
  assert.match(info.body, /休息与急救[\s\S]*data-control="camp-register">登记旅人/);
  assert.doesNotMatch(info.body, /hamlet-aid|Upgrade/);
  const hurt = { ...tower, base: { ...tower.base, hp: 40 } };
  assert.match(campBuildingSheetMarkup({ buildingId: 'hearth-infirmary', storyState: hurt, upgrades }).body,
    /data-control="hamlet-aid">Infirmary quick aid · \+15 HP \/ 20G[\s\S]*Upgrade/);
  assert.doesNotMatch(campBuildingSheetMarkup({ buildingId: 'hearth-infirmary', storyState: hurt, legacyBridge: true, upgrades }).body,
    /hamlet-aid|Upgrade|camp-register/);
});

test('An explicit Custom return takes the status bar without lifting Camp visitor or recovery locks', () => {
  for (const [facts, identity, bannerKey, identityKey, control, actionKey] of [
    [{ storyState: { ...storyState, activeLeg: { scene: { kind: 'combat' } } } }, 'away', 'away', 'awayShort', 'resume-story', 'resumeStory'],
    [{ storyState, legacyBridge: true }, 'away', 'away', 'awayShort', 'resume-story', 'resumeStory'],
    [{ storyRecovery: true }, 'recovery', 'recoverReplace', 'recoveryShort', 'camp-recovery', 'recoverStory'],
  ]) {
    const camp = projectCampState(facts);
    assert.equal(camp.canOpenCustom, true);
    for (const key of ['canOpenVault', 'canUpgrade', 'canAid', 'canSalvage', 'canEmbarkStory']) assert.equal(camp[key], false, key);
    for (const [locale, receipt] of [
      ['en', 'Custom: Abandoned · Row 1/11 · Camp unchanged'],
      ['zh-CN', '自定义：已放弃 · 第 1/11 站 · 营地资产未变'],
    ]) {
      const t = portalTranslator(locale);
      for (const [options, status] of [
        [{ customReceipt: terminal }, t(bannerKey)],
        [{ requestedReturn: returned, customReceipt: terminal }, receipt],
        [{ requestedReturn: returned, customReceipt: { ...terminal, runId: 'replaced' } }, t('replacedReturn')],
      ]) {
        const html = campMarkup({ ...facts, ...options, locale });
        assert.equal(html.match(/<aside class="camp-status" role="status">([^<]*)<\/aside>/)?.[1], status);
        assert.ok(html.includes(`data-portal-camp="${identity}"`));
        assert.ok(html.match(/<header[^>]*>.*?<\/header>/s)?.[0].includes(`<span>${t(identityKey)}</span>`));
        assert.ok(html.includes(`<small>${t(identityKey)}</small>`));
        assert.ok(html.match(/<footer class="camp-footer">.*<\/footer>/)?.[0].includes(`data-control="${control}"`));
        assert.ok(html.includes(`>${t(actionKey)}</button>`));
        assert.doesNotMatch(html, /99G|class="health"|hamlet-aid|hamlet-vault|hamlet-embark/);
      }
    }
  }
});

test('Story Portal and tabless Sandbox share an escaped header and non-scrolling footer', () => {
  for (const [locale, portal, sandbox, back, settings, names] of [
    ['en', 'Portal', 'Sandbox', 'Return to F20', 'Settings', ['Tower', 'Echo']],
    ['zh-CN', '传送门', '远征沙盘', '返回 F20', '设置', ['高塔', '委托']],
  ]) {
    const t = portalTranslator(locale);
    for (const [section, title, intro] of [['chronicle', 'chronicleTitle', 'chronicleIntro'],
      ['echo', 'echoTitle', 'echoIntro'], ['sandbox', 'customTitle', 'customIntro'], ['custom', 'customTitle', 'customIntro']]) {
      const html = portalMarkup({ activeSection: section, locale, body: '<article>Contents</article>',
        footer: '<button>Continue</button>', headerMeta: '<b>Meta</b>' });
      const isSandbox = title === 'customTitle';
      assert.ok(html.includes('data-portal-section="' + (isSandbox ? 'custom' : section) + '"'));
      assert.ok(html.includes('<span class="floor-chip">F20</span> · ' + (isSandbox ? sandbox : portal) + '</strong>'));
      assert.ok(html.includes('<a class="portal-back" href="./worlds.html#camp">' + back + '</a>'));
      assert.ok(html.includes('data-control="settings" aria-haspopup="dialog" aria-label="' + settings + '"'));
      if (isSandbox) assert.doesNotMatch(html, /portal-nav/);
      else {
        const nav = html.match(/<nav class="portal-nav" aria-label="[^"]+">(.*?)<\/nav>/)[1];
        assert.deepEqual([...nav.matchAll(/<a href="([^"]+)"( aria-current="page")?>([^<]+)<\/a>/g)].map(([, href, current, name]) =>
          [href, Boolean(current), name]), Object.entries(PORTAL_HREFS).map(([id, href], i) => [href, id === section, names[i]]));
      }
      assert.doesNotMatch(html, /role="tab|history\.back|<b>Meta<\/b>/);
      assert.match(html, /&lt;b&gt;Meta&lt;\/b&gt;/);
      assert.ok(html.includes('<main class="portal-body"><h1>' + t(title) + '</h1><p>' + t(intro) + '</p>'));
      assert.match(html, /<article>Contents<\/article><\/main>\s*<footer class="portal-footer"><button>Continue<\/button><\/footer>/);
    }
  }
});

test('Portal shell sources have no browser globals, app controllers, or storage imports', async () => {
  for (const module of ['portal-routes', 'portal-copy', 'portal-view', 'worlds-view']) {
    const source = await readFile(new URL(`../../src/ui/${module}.js`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\b(?:localStorage|sessionStorage|indexedDB|window|document)\b/);
    assert.doesNotMatch(source, /['"][^'"\n]*(?:worlds-app|custom-app|storage|traveler-persona)\.js['"]/);
  }
});

test('Arc entry respects explicit destinations and only offers quick start on an empty slot', () => {
  assert.equal(START_HREF, './worlds.html#start');
  for (const identity of ['no-traveler', 'ready', 'away', 'recovery']) for (const pending of [true, false]) {
    const camp = { kind: 'camp', identity };
    for (const hash of ['', '#start']) {
      const expected = identity === 'no-traveler' ? { kind: 'start' } :
        identity === 'away' || (identity === 'ready' && pending) ? { kind: 'resume-story' } : camp;
      assert.deepEqual(resolveArcEntry({ hash, identity, pending }), expected);
    }
    for (const hash of ['#camp', '#camp/return/r1/1', '#portal/chronicle', '#portal/echo']) {
      assert.deepEqual(resolveArcEntry({ hash, identity, pending }), { ...parsePortalHash(hash), identity });
    }
  }
});
