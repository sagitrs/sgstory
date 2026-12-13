import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { arcPublic, arcTower, createArc, stepArc, storyCopy } from '../../src/engine/arc-run.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';
import { draftHint, effectiveFaceKey, storyFace, upgradeComparison } from '../../src/ui/arc-faces.js';
import { routeStrip, shopDelta } from '../../src/ui/arc-route-copy.js';
import { towerModel } from '../../src/ui/tower-view.js';
import { towerTranslator } from '../../src/ui/tower-copy.js';
import { arcStage, arcStageText, STAGE_TEXT_KEYS } from '../../src/ui/arc-stage.js';
import { stageCase, fixtureCopy, fixtureItem, STAGE_CASES, STATES, campaignId, revision, seed }
  from '../fixtures/arc-stage.mjs';

const CSS = readFileSync(new URL('../../src/ui/styles/arc-stage.css', import.meta.url), 'utf8');
const SOURCE = readFileSync(new URL('../../src/ui/arc-stage.js', import.meta.url), 'utf8');
const render = (name, locale = 'zh', patch = {}) => {
  const config = stageCase(name, locale);
  return arcStage({ view: config.view, local: config.local, locale: config.locale,
    copy: fixtureCopy, formatItem: fixtureItem, ...patch });
};
const actionsOf = screen => Object.values(screen.actions);
const choiceActions = screen => actionsOf(screen).filter(action => action.kind === 'choice');

test('exports the stage screen contract and rejects malformed input', () => {
  const screen = render('doors');
  assert.match(screen.html, /^<div data-arc="stage"/);
  assert.equal(screen.vm, null);
  assert.equal(typeof screen.html, 'string');
  assert.throws(() => arcStage(), /view must be a Public9 object/);
  assert.throws(() => arcStage({ view: null, copy: fixtureCopy, formatItem: fixtureItem }),
    /view must be a Public9 object/);
  assert.throws(() => arcStage({ view: {} }), /copy\(key, locale\) must be injected/);
  assert.throws(() => arcStage({ view: {}, copy: () => '', formatItem: null }),
    /formatItem\(id, locale\) must be injected/);
  const config = stageCase('doors');
  assert.throws(() => arcStage({ ...config, view: config.view, local: config.local, locale: 'fr',
    copy: fixtureCopy, formatItem: fixtureItem }), /Unknown arc-stage locale/);
  assert.throws(() => stageCase('nope'), /Unknown arc-stage case/);
});

test('owned bilingual copy keys resolve in both locales without truncation', () => {
  assert.ok(STAGE_TEXT_KEYS.length > 40);
  for (const key of STAGE_TEXT_KEYS) {
    const zh = arcStageText(key, 'zh');
    const en = arcStageText(key, 'en');
    assert.equal(typeof zh, 'string', `${key} zh`);
    assert.equal(typeof en, 'string', `${key} en`);
    assert.ok(zh.length > 0, `${key} zh is empty`);
    assert.ok(en.length > 0, `${key} en is empty`);
    assert.ok(zh.length <= 160, `${key} zh is too long`);
    assert.ok(en.length <= 160, `${key} en is too long`);
  }
  assert.throws(() => arcStageText('definitelyNotAKey', 'zh'), /Unknown arc-stage copy key/);
  assert.throws(() => arcStageText('kicker', 'fr'), /Unknown arc-stage locale/);
  assert.equal(arcStageText('kicker', 'zh-CN'), '战场');
});

test('every fixture state maps unique action keys and never emits a stamp', () => {
  const allowedLocal = new Set(['advanced', 'more', 'pause', 'resume', 'recall', 'cancel', 'camp', 'tavern',
    'sandbox', 'seed', 'principal', 'select-card', 'select-slot', 'unpair', 'keep']);
  for (const { state, case: caseName } of STATES) {
    for (const locale of ['zh', 'en']) {
      const screen = render(caseName, locale);
      const seen = new Set();
      for (const match of screen.html.matchAll(/data-arc-action="([^"]+)"/g)) {
        assert.ok(!seen.has(match[1]), `${state} ${locale}: duplicate key ${match[1]}`);
        seen.add(match[1]);
        assert.ok(screen.actions[match[1]], `${state} ${locale}: ${match[1]} has no action`);
      }
      for (const [key, action] of Object.entries(screen.actions)) {
        assert.ok(seen.has(key), `${state} ${locale}: action ${key} is never rendered`);
        assert.ok(['start', 'choice', 'submit', 'local'].includes(action.kind), `${state}: ${key} kind`);
        if (action.kind === 'local') assert.ok(allowedLocal.has(action.id), `${state}: local ${action.id}`);
        if (action.kind === 'submit') assert.notEqual(action.intent?.confirmed, true);
      }
      assert.equal(screen.vm, null);
      assert.doesNotMatch(screen.html, /revision/i);
      assert.doesNotMatch(screen.html, /confirmed="true"/);
    }
  }
});

test('fork doors always show risk and gain, including real gold ranges and relic odds', () => {
  const zh = render('doors', 'zh');
  assert.match(zh.html, /data-arc-stage="doors"/);
  assert.match(zh.html, /普通战/);
  assert.match(zh.html, /金币 14–18G/);
  assert.match(zh.html, /精英战/);
  assert.match(zh.html, /遗物机会/);
  const en = render('doors', 'en');
  assert.match(en.html, /Normal fight/);
  assert.match(en.html, /Gold 14–18G/);
  assert.match(en.html, /Elite fight/);
  assert.match(en.html, /Relic chance/);
  // Each door maps its own choice into a real action.
  const screen = render('doors');
  assert.deepEqual(choiceActions(screen).map(action => action.key),
    ['verb/door-normal/select-node', 'verb/door-elite/select-node']);
  assert.match(screen.html, /data-arc-door="door-normal"[\s\S]*?data-arc-action="door-door-normal"/);
});

test('R3/R6 doors expose the public conflict and minigame cue', () => {
  const config = stageCase('doors');
  config.view.doors = [{ id: 'door-conflict', type: 'event', riskKey: 'conflict', gainKey: 'minigame' }];
  config.view.choices = [];
  const screen = arcStage({ ...config, copy: fixtureCopy, formatItem: fixtureItem });
  assert.match(screen.html, /公开冲突/);
  assert.match(screen.html, /矿局收益/);
  assert.match(screen.html, /data-arc-door-minigame="true"/);
  assert.equal(screen.html.match(/data-arc-action=/g)?.length ?? 0, 0, 'no fake door action');
});

test('a single-door floor still renders its one door instead of an empty map', () => {
  const config = stageCase('doors');
  config.view.doors = [config.view.doors[0]];
  config.view.choices = [config.view.choices[0]];
  const screen = arcStage({ ...config, copy: fixtureCopy, formatItem: fixtureItem });
  assert.match(screen.html, /data-arc-door-count="1"/);
  assert.equal((screen.html.match(/data-arc-door="/g) ?? []).length, 1);
  assert.equal(choiceActions(screen).length, 1);
  // Unknown risk or gain keys fail loudly instead of silently inventing a label.
  const badRisk = stageCase('doors');
  badRisk.view.doors[0].riskKey = 'mystery';
  assert.throws(() => arcStage({ ...badRisk, copy: fixtureCopy, formatItem: fixtureItem }),
    /Unknown arc-stage door risk key/);
  const badGain = stageCase('doors');
  badGain.view.doors[0].gainKey = 'mystery';
  assert.throws(() => arcStage({ ...badGain, copy: fixtureCopy, formatItem: fixtureItem }),
    /Unknown arc-stage door gain key/);
});

test('shops put the 25G smith and the material first and show the shortfall', () => {
  const screen = render('shop', 'zh');
  assert.match(screen.html, /data-arc-primary-count="2"/);
  const first = screen.html.indexOf('data-arc-choice="arc/-/smith"');
  const second = screen.html.indexOf('data-arc-choice="verb/shop/freight"');
  assert.ok(first !== -1 && second !== -1 && first < second, 'smith leads, material follows');
  assert.match(screen.html, /定向锻造：升级一张牌/);
  assert.match(screen.html, /代价 25G/);
  assert.match(screen.html, /data-arc-cost-gold="25"/);
  assert.match(screen.html, /data-arc-gain>收益 定向升级/);
  // The unaffordable material stays visible with its gap and reason, but is inert.
  assert.match(screen.html, /data-arc-choice="verb\/shop\/freight"[\s\S]*?aria-disabled="true"/);
  assert.match(screen.html, /还差 7G/);
  assert.match(screen.html, /data-arc-shortfall="7"/);
  assert.match(screen.html, /data-arc-reason="notEnoughGold"/);
  assert.ok(!choiceActions(screen).some(action => action.key === 'verb/shop/freight'));
  const freight = screen.html.match(/<li class="arc-stage-choice is-disabled" data-arc-choice="verb\/shop\/freight"[\s\S]*?<\/li>/)?.[0] ?? '';
  assert.doesNotMatch(freight, /data-arc-action=/);
});

test('only one valid event choice means exactly one primary button', () => {
  const config = stageCase('bardin');
  config.view.choices = config.view.choices.filter(choice => choice.key === 'verb/bardin/lend-a-hand');
  const screen = arcStage({ ...config, copy: fixtureCopy, formatItem: fixtureItem });
  assert.match(screen.html, /data-arc-primary-count="1"/);
  assert.equal((screen.html.match(/data-arc-choice="/g) ?? []).length, 1);
  assert.equal(choiceActions(screen).length, 1);
  assert.doesNotMatch(screen.html, /data-arc-more=/);
  assert.match(screen.html, /扶稳膝盖（7 HP）/);
  assert.match(screen.html, /代价 7 HP/);
});

test('Bardin highlights the 7 HP help first and keeps secondary actions one layer down', () => {
  const screen = render('bardin', 'en');
  const help = screen.html.indexOf('data-arc-choice="verb/bardin/lend-a-hand"');
  const trade = screen.html.indexOf('data-arc-choice="verb/bardin/trade"');
  assert.ok(help !== -1 && trade !== -1 && help < trade, 'help leads');
  assert.match(screen.html, /Steady the knee \(7 HP\)/);
  assert.match(screen.html, /7 HP/);
  // Secondary talk/attack/leave wait behind a single more toggle.
  assert.doesNotMatch(screen.html, /data-arc-choice="verb\/bardin\/talk"/);
  assert.match(screen.html, /data-arc-action="more"/);
  assert.match(screen.html, /More options \(3\)/);
  const expanded = render('more', 'en');
  assert.match(expanded.html, /data-arc-more="open"/);
  assert.match(expanded.html, /data-arc-choice="verb\/shop\/stock"/);
  assert.match(expanded.html, /data-arc-choice="verb\/shop\/talk"/);
  assert.match(expanded.html, /data-arc-choice="verb\/shop\/leave"/);
  assert.match(expanded.html, /Fewer options/);
});

test('picker, confirm and cancel hooks survive without inventing commands', () => {
  const config = stageCase('bardin');
  config.local.dialog = 'more';
  const screen = arcStage({ ...config, copy: fixtureCopy, formatItem: fixtureItem });
  const attack = screen.html.match(/<button[^>]*data-arc-choice-key="verb\/bardin\/attack"[^>]*>/)?.[0] ?? '';
  assert.match(attack, /data-arc-picker="native"/);
  assert.match(attack, /aria-haspopup="dialog"/);
  assert.match(attack, /data-arc-picker-verb="attack"/);
  assert.match(attack, /data-arc-picker-entity="bardin"/);
  assert.match(attack, /data-arc-picker-ids="bardin"/);
  assert.match(attack, /data-arc-focus-key=/);

  const guard = render('escort', 'en');
  assert.match(guard.html, /data-arc-confirm="true"/);
  assert.match(guard.html, /Needs confirmation/);

  const dialog = stageCase('shop');
  dialog.local.dialog = 'picker';
  const cancel = arcStage({ ...dialog, copy: fixtureCopy, formatItem: fixtureItem });
  assert.match(cancel.html, /data-arc-action="cancel"/);
  assert.equal(cancel.actions.cancel.kind, 'local');
  assert.equal(cancel.actions.cancel.id, 'cancel');
});

test('the in-fight escort banner is one separated line and never auto-pays', () => {
  const zh = render('escort', 'zh');
  assert.match(zh.html, /data-arc-stage="escort"/);
  assert.match(zh.html, /data-arc-escort-line>护送 1\/2 · 花 1 能量保护</);
  const en = render('escort', 'en');
  assert.match(en.html, /Escort 1\/2 · Pay 1 Energy to guard/);
  // The banner is its own section with a live region and an explicit confirm hook.
  assert.match(zh.html, /data-arc-stage="escort"[^>]*aria-live="polite"/);
  assert.match(zh.html, /data-arc-confirm="true"/);
  // No END_TURN or payment intent is emitted by the stage.
  for (const action of actionsOf(zh)) {
    assert.ok(['choice', 'submit', 'local'].includes(action.kind));
    assert.notEqual(action.intent?.type, 'END_TURN');
    assert.notEqual(action.intent?.confirmed, true);
  }
  assert.doesNotMatch(zh.html, /END_TURN|data-arc-hand|data-arc-intent|data-arc-pile/);
  // Already-used guard turns the same line into a clear status instead of a fake button.
  const spent = stageCase('escort');
  spent.view.choices = [];
  const screen = arcStage({ ...spent, copy: fixtureCopy, formatItem: fixtureItem });
  assert.match(screen.html, /护送 1\/2 · 本场无法再保护/);
  assert.equal(choiceActions(screen).length, 0);
});

test('R11 shows duel and deliver side by side with separate missing reasons', () => {
  const screen = render('endpoint', 'zh');
  assert.match(screen.html, /data-arc-stage="endpoint"/);
  assert.match(screen.html, /data-arc-endpoint-action="duel"/);
  assert.match(screen.html, /data-arc-endpoint-action="deliver"/);
  const actions = screen.html.match(/data-arc-endpoint-action="[^"]+"/g) ?? [];
  assert.equal(actions.length, 2, 'both endpoint buttons render');
  // Missing stamps and missing material are distinct, visible reasons.
  assert.match(screen.html, /data-arc-reason="stamps">还缺 1 枚胜印/);
  assert.match(screen.html, /data-arc-reason="missingMaterial">胜印 1\/2 · 缺炉渣 ×1/);
  assert.match(screen.html, /data-arc-action="endpoint-duel"/);
  assert.ok(!choiceActions(screen).some(action => action.key === 'verb/-/deliver'));
  const deliver = screen.html.match(/<button[^>]*data-arc-endpoint-action="deliver"[^>]*>/)?.[0] ?? '';
  assert.match(deliver, /aria-disabled="true"/);
  assert.doesNotMatch(deliver, /data-arc-action=/);
  // Once both conditions hold, the deliver button becomes a real mapped action.
  const ready = stageCase('endpoint');
  ready.view.contract = { ...ready.view.contract, stamps: [5, 7], buildReady: true, material: true, canDeliver: true };
  ready.view.choices[1] = { ...ready.view.choices[1], enabled: true, reasonKey: null };
  const open = arcStage({ ...ready, copy: fixtureCopy, formatItem: fixtureItem });
  assert.match(open.html, /胜印 2\/2 · 炉渣已备/);
  assert.equal(open.actions['endpoint-deliver'].key, 'verb/-/deliver');
  assert.ok(choiceActions(open).some(action => action.key === 'verb/-/deliver'));
});

test('relic details show when, what and which card, never icon-only', () => {
  const screen = render('relic', 'zh');
  assert.match(screen.html, /data-arc-relic="lodged-rivet"/);
  assert.match(screen.html, /嵌死铆钉/);
  assert.match(screen.html, /每场战斗首次打出 \+3 格挡/);
  assert.match(screen.html, /data-arc-relic-when><dt>何时<\/dt><dd>每场战斗首次打出组合牌时。/);
  assert.match(screen.html, /data-arc-relic-effect><dt>作用<\/dt><dd>获得 \+3 格挡。/);
  assert.match(screen.html, /data-arc-relic-synergy><dt>组合卡牌<\/dt><dd>与斗志或双斩组合。/);
  const text = screen.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.ok(text.length > 40, 'relic detail is textual');
  // Blank story keys render an explicit empty cell instead of throwing.
  const blank = stageCase('relic');
  blank.view.relics[0].triggerKey = '';
  blank.view.relics[0].effectKey = '';
  blank.view.relics[0].synergyKey = '';
  const bare = arcStage({ ...blank, copy: fixtureCopy, formatItem: fixtureItem });
  assert.match(bare.html, /data-arc-relic-when><dt>何时<\/dt><dd><\/dd>/);
  // Unknown item ids are caller errors, not silently humanized.
  const missing = stageCase('relic');
  missing.view.relics[0].id = 'not-an-item';
  assert.throws(() => arcStage({ ...missing, copy: fixtureCopy, formatItem: fixtureItem }),
    /Unknown arc-stage fixture item/);
});

test('dig deployment offers exactly the +6 block and +1 energy choices', () => {
  const screen = render('deploy', 'zh');
  assert.match(screen.html, /data-arc-stage="deploy"/);
  assert.match(screen.html, /开场格挡 \+6/);
  assert.match(screen.html, /首回合能量 \+1/);
  const keys = choiceActions(screen).map(action => action.key);
  assert.deepEqual(keys, ['arc/-/deploy-block', 'arc/-/deploy-energy']);
  const block = screen.html.indexOf('data-arc-choice="arc/-/deploy-block"');
  const energy = screen.html.indexOf('data-arc-choice="arc/-/deploy-energy"');
  assert.ok(block < energy, 'block leads');
  // Without projected choices the pending deploy still yields the frozen pair
  // of preview intents, never a confirmed command.
  const bare = stageCase('deploy');
  bare.view.choices = [];
  const fallback = arcStage({ ...bare, copy: fixtureCopy, formatItem: fixtureItem });
  const submits = actionsOf(fallback).filter(action => action.kind === 'submit');
  assert.deepEqual(submits.map(action => action.intent),
    [{ type: 'ARC', op: 'deploy', pick: 'block' }, { type: 'ARC', op: 'deploy', pick: 'energy' }]);
  assert.match(fallback.html, /\+6 开场格挡/);
  assert.match(fallback.html, /\+1 首回合能量/);
  assert.ok(fallback.html.includes('开场格挡') && fallback.html.includes('首回合能量'));
});

test('every interpolation is escaped, including injected copy and item names', () => {
  const config = stageCase('shop');
  config.view.choices[0].args.itemName = '"><script>alert(1)</script>';
  const screen = arcStage({ ...config, copy: fixtureCopy, formatItem: fixtureItem });
  assert.doesNotMatch(screen.html, /<script>/);
  assert.match(screen.html, /&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  const hostile = stageCase('relic');
  hostile.view.relics[0].id = 'lodged-rivet';
  const items = (id, locale) => id === 'lodged-rivet'
    ? { name: '<img src=x onerror=alert(1)>', rules: '"><b>bold</b>' } : fixtureItem(id, locale);
  const escaped = arcStage({ ...hostile, copy: fixtureCopy, formatItem: items });
  assert.doesNotMatch(escaped.html, /<img src=x/);
  assert.doesNotMatch(escaped.html, /<b>/);
  assert.match(escaped.html, /&lt;img src=x onerror=alert\(1\)&gt;/);

  const doors = stageCase('doors');
  doors.view.doors[0].id = '"><svg onload=alert(1)>';
  doors.view.choices[0].intent.entityId = '"><svg onload=alert(1)>';
  const doorScreen = arcStage({ ...doors, copy: fixtureCopy, formatItem: fixtureItem });
  assert.doesNotMatch(doorScreen.html, /<svg onload/);
  assert.match(doorScreen.html, /&quot;&gt;&lt;svg onload=alert\(1\)&gt;/);
});

test('disabled choices expose a reason but never an action; unknown reasons throw', () => {
  const screen = render('shop');
  const disabled = screen.html.match(/<li class="arc-stage-choice is-disabled"[\s\S]*?<\/li>/g) ?? [];
  assert.equal(disabled.length, 1);
  assert.doesNotMatch(disabled[0], /data-arc-action=/);
  assert.match(disabled[0], /data-arc-reason="notEnoughGold"/);
  const unknown = stageCase('shop');
  unknown.view.choices[1].reasonKey = 'mystery';
  assert.throws(() => arcStage({ ...unknown, copy: fixtureCopy, formatItem: fixtureItem }),
    /Unknown arc-stage reason key/);
});

test('the stage is presentation only: no storage, stamps or engine writes', () => {
  assert.doesNotMatch(SOURCE, /localStorage|sessionStorage|indexedDB|createArcStore|fetch\(/);
  assert.doesNotMatch(SOURCE, /revision\s*:/);
  assert.doesNotMatch(SOURCE, /confirmed\s*:\s*true/);
  assert.doesNotMatch(SOURCE, /quoteArc|stepArc|createArc|arcPublic|arcTower/);
  for (const { case: caseName } of STATES) {
    const screen = render(caseName);
    assert.equal(screen.vm, null);
    for (const action of actionsOf(screen)) {
      if (action.kind === 'choice') assert.equal(action.intent, undefined, 'choices carry only their key');
      if (action.kind === 'submit') assert.equal(action.intent?.confirmed, undefined);
    }
  }
});

test('CSS stays under [data-arc], reuses the shared tokens and respects reduced motion', () => {
  for (const line of CSS.split('\n')) {
    const selector = line.trim();
    if (!selector || selector.startsWith('/*') || selector.startsWith('*') || selector.startsWith('@') ||
        selector.startsWith('}') || /^[a-z-]+\s*:/.test(selector) || selector.startsWith('--')) continue;
    if (!selector.endsWith('{')) continue;
    assert.ok(selector.includes('[data-arc]') || selector.startsWith('[data-arc-stage-host]'), `Unscoped selector: ${selector}`);
  }
  for (const token of ['--arc-panel', '--arc-accent', '--arc-text', '--arc-line',
    '--arc-radius', '--arc-gap', '--arc-muted']) {
    assert.ok(CSS.includes(token), `Missing reusable token ${token}`);
  }
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(CSS, /\.arc-stage-endpoint-actions \{[\s\S]*?grid-template-columns: repeat\(2/);
});

test('the shared fixture identity and case set stay frozen', () => {
  assert.equal(campaignId, 'arc-fixture');
  assert.equal(seed, 0);
  assert.equal(revision, 12);
  for (const name of ['doors', 'shop', 'bardin', 'escort', 'relic', 'deploy']) {
    assert.ok(STAGE_CASES.includes(name), `${name} is covered`);
    const config = stageCase(name);
    assert.equal(config.view.campaignId, 'arc-fixture');
    assert.equal(config.view.revision, 12);
    assert.equal(config.view.job, 'warrior');
    assert.ok(['zh', 'en'].includes(config.locale));
    assert.deepEqual(config.view.contract.stamps, [5]);
    assert.equal(config.view.contract.accepted, true);
    assert.equal(config.view.contract.material, false);
    assert.deepEqual(config.view.legacy.cards.map(card => card.cardId), ['grit', 'twin-cut']);
    assert.ok(config.view.legacy.cards[0].upgraded);
    assert.deepEqual(config.view.legacy.slots.map(card => card.cardId), ['strike', 'defend']);
  }
  assert.equal(stageCase('doors', 'en').locale, 'en');
  assert.equal(stageCase('doors', 'fr').locale, 'zh');
  assert.deepEqual(STATES.map(entry => entry.state), ['fork-risk', 'event-two', 'shop-two', 'more-actions',
    'escort-turn', 'endpoint-both', 'relic-detail', 'dig-choice', 'clear-draft']);
});

test('rendered zh and en text differ and never leak internal keys', () => {
  for (const { case: caseName } of STATES) {
    const zh = render(caseName, 'zh').html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const en = render(caseName, 'en').html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    assert.notEqual(zh, en, `${caseName}: locales differ`);
    for (const text of [zh, en]) {
      assert.doesNotMatch(text, /riskNormal|titleDoors|moreOptions|reasonNotEnoughGold|undefined|null|tower:\d+|leg\s*\d+:spoil:|\bcard\s+\d+\b|\b(strike|defend|grit)\b/);
    }
  }
});

test('localized floors, clear draft and inline labels read naturally', () => {
  for (const locale of ['zh', 'en']) {
    const en = locale === 'en';
    assert.match(render('doors', locale).html, en ? /F22 · Row 2/ : /22层 · 第 2 行/);
    const draft = render('clear', locale).html;
    assert.match(draft, en ? />Clear Draft<.*>Grit<.*>Skip</s : />通层选牌<.*>斗志<.*>跳过</s);
    assert.doesNotMatch(draft, />(Event|事件)</);
    assert.match(render('relic', locale).html, en ? /Rules: <\/span>/ : /规则：<\/span>/);
    assert.match(render('deploy', locale).html, en ? /Last step: <\/span>/ : /上一步结果：<\/span>/);
  }
});

function replay(name, count, seed = 0, job = 'warrior') {
  const { init, commands } = campaignCase(name, { job, seed });
  return commands.slice(0, count).reduce((state, command) => stepArc(state, command).state, createArc(init));
}

function decisionScreen(view, { balance, locale = 'en', expanded = false } = {}) {
  const screen = arcStage({ view, balance, locale, local: { dialog: expanded ? 'more' : null },
    copy: storyCopy, formatItem: id => ({ name: towerTranslator(locale)(id) }) });
  const buttons = [...screen.html.matchAll(/<button[^>]*>/g)].map(match => match[0]);
  const keys = [];
  for (const button of buttons) {
    if (button.includes('aria-disabled="true"')) {
      assert.doesNotMatch(button, /data-arc-action=/);
      continue;
    }
    const key = button.match(/data-arc-action="([^"]+)"/)?.[1];
    assert.ok(key && screen.actions[key], button);
    assert.ok(button.includes(`data-arc-focus-key="${key}"`));
    keys.push(key);
    const action = screen.actions[key];
    if (action.kind === 'choice') {
      assert.ok(view.choices.some(c => c.key === action.key && c.enabled));
      assert.ok(button.includes(`data-arc-choice-key="${action.key}"`));
    }
  }
  assert.deepEqual(keys.sort(), Object.keys(screen.actions).sort());
  assert.equal((screen.html.match(/data-arc="stage"/g) ?? []).length, 1);
  if (screen.decision === 'endpoint') {
    for (const verb of ['duel', 'deliver']) {
      assert.equal(screen.html.split(`data-arc-endpoint-action="${verb}"`).length, 2);
    }
    assert.equal(screen.html.match(/data-arc-endpoint-action=/g).length, 2);
  }
  return screen;
}

const arrival = replay('legacy', 50);
const f0 = arcPublic(arrival);
const freight = f0.choices.find(c => c.key === 'freight/sealed-forge-core/-');
const shop = arcPublic(replay('shop'));

test('F0 quotes freight once and F1 keeps delivery as a separate confirmed action', () => {
  assert.equal(f0.revision, 50);
  const screen = decisionScreen(f0, { balance: 53 });
  assert.equal(screen.decision, 'endpoint');
  assert.match(screen.html, /Escort 2\/2 · Missing Sealed Forge Core/);
  assert.match(screen.html, /Buy core 30G · 53 → 23G/);
  assert.match(screen.html, /Duel · Piston Colossus, 78 HP\. Defeat ends the leg\./);
  assert.match(screen.html, /Deliver · Spend the core to clear without fighting\./);
  assert.doesNotMatch(screen.html, /60G|attack\/|data-arc-action="endpoint-deliver"/);
  assert.deepEqual(screen.actions['endpoint-freight'], { kind: 'choice', key: freight.key });
  assert.equal(screen.actions['endpoint-duel'].key, 'duel/colossus/-');
  assert.match(screen.html, /endpoint-freight"[^>]*data-arc-confirm="true"/);
  const zh = decisionScreen(f0, { balance: 53, locale: 'zh' });
  assert.match(zh.html, /胜印 2\/2 · 缺封印炉芯 ×1/);
  assert.match(zh.html, /购买炉芯 30G · 53 → 23G/);
  assert.match(zh.html, /决斗 · 活塞巨像 78 HP，战败结束本程/);
  assert.match(zh.html, /交付 · 消耗炉芯，免战通层/);

  const { commands } = campaignCase('legacy');
  const f1 = arcPublic(stepArc(arrival, commands[50]).state);
  assert.equal(f1.revision, 51);
  assert.equal(f1.scene, 'endpoint');
  const ready = decisionScreen(f1, { balance: 23 });
  assert.match(ready.html, /Sealed Forge Core ready · Balance 23G/);
  assert.doesNotMatch(ready.html, /endpoint-freight|Buy core/);
  assert.match(ready.html, /arc-primary" data-arc-action="endpoint-deliver"[^>]*data-arc-confirm="true"/);
  assert.equal(ready.actions['endpoint-deliver'].key, 'deliver/crown-anvil/-');
  assert.ok(ready.actions['endpoint-duel']);
});

test('F−, missing stamps and build restrictions show why delivery remains locked', () => {
  const denied = decisionScreen(arcPublic(replay('endpoint-denied')));
  assert.match(denied.html, /Escort 0\/2 · Sealed Forge Core ready/);
  assert.match(denied.html, /data-arc-reason="contractRequired"/);
  assert.match(denied.html, /Need 2 more stamps/);
  assert.ok(denied.actions['endpoint-duel']);
  assert.doesNotMatch(denied.html, /endpoint-freight|data-arc-action="endpoint-deliver"/);
  const blocked = decisionScreen({ ...f0, contract: { ...f0.contract, stamps: [5], buildReady: false },
    choices: f0.choices.map(c => c.key.startsWith('deliver/') ? { ...c, reasonKey: 'contractRequired' } : c) });
  assert.match(blocked.html, /Escort 1\/2 · Missing Sealed Forge Core/);
  assert.match(blocked.html, /data-arc-reason="contractRequired">Need 1 more stamp/);
  assert.match(blocked.html, /data-arc-reason="buildRequired"/);
  assert.doesNotMatch(blocked.html, /Accept the escort|data-arc-action="endpoint-deliver"/);
  const unbuilt = decisionScreen({ ...f0, contract: { ...f0.contract, material: true, buildReady: false },
    choices: f0.choices.filter(c => c !== freight).map(c =>
      c.key.startsWith('deliver/') ? { ...c, reasonKey: 'buildRequired', cost: { gold: 0 } } : c) });
  assert.equal(unbuilt.html.match(/data-arc-reason="buildRequired"/g).length, 1);
  assert.equal(unbuilt.actions['endpoint-deliver'], undefined);
});

test('missing freight, unknown balance and zero gold never invent a quote or an action', () => {
  const without = decisionScreen({ ...f0, choices: f0.choices.filter(c => c !== freight) });
  assert.doesNotMatch(without.html, /30G|endpoint-freight|Balance|→/);
  assert.match(decisionScreen(f0).html, /Buy core 30G<\/button>/);
  const poor = decisionScreen({ ...f0, choices: f0.choices.map(c => c === freight ?
    { ...c, enabled: false, intent: null, args: { shortfall: 30 }, reasonKey: 'notEnoughGold' } : c) }, { balance: 0 });
  assert.match(poor.html, /Balance 0G/);
  assert.match(poor.html, /Buy core 30G · 30G short/);
  assert.match(poor.html, /data-arc-reason="notEnoughGold"/);
  assert.doesNotMatch(poor.html, /data-arc-action="endpoint-freight"|60G/);
});

test('F+ only registers available readers, prefers duel to attack and rejects duplicate public keys', () => {
  const closed = decisionScreen(f0);
  assert.match(closed.html, /aria-expanded="false"[^>]*>Talk &amp; inspect/);
  assert.deepEqual(closed.actions.more, { kind: 'local', id: 'more' });
  assert.doesNotMatch(closed.html, /endpoint-talk|endpoint-observe/);
  const open = decisionScreen(f0, { expanded: true });
  assert.match(open.html, /aria-expanded="true"/);
  assert.equal(open.actions['endpoint-talk'].key, 'talk/colossus/-');
  assert.equal(open.actions['endpoint-observe'].key, 'observe/crown-anvil/-');
  const choices = f0.choices.filter(c => !/^(duel|talk)\//.test(c.key)).map(c =>
    c.key.startsWith('observe/') ? { ...c, enabled: false, intent: null } : c);
  const alias = decisionScreen({ ...f0, choices }, { expanded: true });
  assert.equal(alias.actions['endpoint-duel'].key, 'attack/colossus/-');
  assert.match(alias.html, /If you lose to Piston Colossus, the leg ends/);
  assert.doesNotMatch(alias.html, /aria-expanded|endpoint-observe|\d+ HP/);
  assert.throws(() => decisionScreen({ ...f0, choices: [...choices, freight] }), /duplicate choice key/);
});

test('later floors resolve authored opponents and use the projected material and charge', () => {
  const screen = decisionScreen({ ...f0, contract: { ...f0.contract, itemId: 'tide-flask', material: true, canDeliver: true },
    choices: [{ key: 'duel/varna/-', enabled: true, args: { hp: 108 } },
      { key: 'deliver/weir-intake/-', enabled: true, cost: { gold: 7 } }] });
  assert.match(screen.html, /Varna of the Weir, 108 HP/);
  assert.match(screen.html, /Tide Flask \+ 7G/);
});

test('R11 alone never replaces rewards, drafts, doors, fights or pending choices', () => {
  for (const name of ['relic', 'clear', 'doors', 'escort', 'deploy']) {
    const config = stageCase(name);
    config.view.row = 11;
    const screen = render(name, 'zh', config);
    assert.equal(screen.decision, null);
    assert.doesNotMatch(screen.html, /data-arc-endpoint-action/);
  }
  assert.equal(decisionScreen({ ...f0, pending: { kind: 'legacy' } }).decision, null);
  assert.equal(decisionScreen({ ...f0, scene: 'reward', choices: [] }).decision, null);
});

test('S0 and S+ pin one pass outside the fold and retain smith selection and payment', () => {
  assert.equal(shop.revision, 22);
  for (const expanded of [false, true]) {
    const { html, actions, decision } = decisionScreen(shop, { expanded, locale: 'zh' });
    assert.equal(decision, 'shop');
    assert.equal(actions['choice-1'].key, 'smith/-/-');
    assert.equal(actions['choice-2'].key, 'buy/good/-');
    assert.match(html, /smith\/-\/-"[^>]*data-arc-confirm="true" data-arc-picker="card"/);
    assert.match(html, /buy\/good\/-"[^>]*data-arc-confirm="true"/);
    assert.match(html, /代价 25G.*代价 30G/s);
    assert.ok(html.indexOf('data-arc-action="more"') < html.indexOf('data-arc-choice="smith/-/-"'));
    assert.equal(html.match(/pass\/-\/-/g).length, 1);
    assert.match(html, /<footer[^>]*><button[^>]*data-arc-action="shop-leave" data-arc-choice-key="pass\/-\/-"/);
    assert.doesNotMatch(html, /shop-leave"[^>]*data-arc-confirm/);
    assert.deepEqual(actions['shop-leave'], { kind: 'choice', key: 'pass/-/-' });
    if (!expanded) {
      assert.match(html, /更多（5）/);
      assert.doesNotMatch(html, /notEnoughGold|observe\//);
    } else {
      assert.match(html, /收起选项/);
      assert.equal(html.match(/data-arc-reason="notEnoughGold"/g).length, 4);
      assert.match(html, /代价 200G.*还差 170G/s);
      assert.equal(actions['choice-7'].key, 'observe/shop-counter/-');
    }
  }
});

test('no synthetic shop leave and event pass stays in its original fold', () => {
  const choices = shop.choices.filter(c => c.key !== 'pass/-/-');
  assert.doesNotMatch(decisionScreen({ ...shop, choices }).html, /shop-leave/);
  assert.doesNotMatch(decisionScreen({ ...shop, choices: [...choices, { key: 'pass/-/-', enabled: false }] }).html, /shop-leave/);
  for (const row of [3, 6]) {
    const event = { ...shop, scene: 'event', row };
    assert.doesNotMatch(decisionScreen(event).html, /pass\/-\/-|shop-leave/);
    const open = decisionScreen(event, { expanded: true });
    assert.equal(open.decision, null);
    assert.equal(open.actions['choice-3'].key, 'pass/-/-');
  }
});

function projected(index, locale = 'en', job = 'warrior', campaign = 'legacy') {
  const state = replay(campaign, index, campaign === 'legacy' ? '0' : 0, job);
  const view = arcPublic(state);
  const vm = towerModel(arcTower(state), locale === 'en' ? 'en' : 'zh', { arcView: view });
  const faces = {}, hintByKey = {}, comparison = {};
  const deck = vm.view.deck;
  for (const { key, args } of view.choices) {
    const cardId = args.kind === 'card' ? args.id : args.cardId;
    if (!cardId) continue;
    const candidate = storyFace({ cardId }, vm.print);
    faces[key] = candidate;
    hintByKey[key] = draftHint({ candidate, deck, locale });
    comparison[key] = { copies: deck.filter(card =>
      effectiveFaceKey(storyFace(card, vm.print)) === effectiveFaceKey(candidate)).length };
  }
  const flow = { faces, comparison, hintByKey,
    relicLines: view.relics.map(({ id }) => ({ id, item: vm.item(id) })),
    stakes: vm.event && { eventId: vm.event.id },
    route: routeStrip({ ...view, locale, rows: [{ row: view.row + 1, types: ['shop'] }, { row: view.row + 2, types: ['normal'] }] }) };
  const config = { view, locale, balance: vm.view.gold, formatItem: vm.item, copy: storyCopy, flow };
  return { view, vm, flow, paint: patch => arcStage({ ...config, ...patch }) };
}

test('both first rewards expose all real cards, one in-row hint, a single relic and independent Take and Skip', () => {
  for (const locale of ['zh-CN', 'en']) {
    for (const job of ['warrior', 'rogue']) {
      const { flow, paint, view } = projected(job === 'warrior' ? 5 : 13, locale, job);
      const initial = paint();
      assert.equal(initial.decision, 'draft');
      assert.match(initial.html, /data-arc-action="draft-take" disabled/);
      assert.equal(initial.actions['draft-take'], undefined);
      assert.equal(initial.actions['draft-skip'].key, 'draft/-/-');
      assert.equal(initial.html.match(/aria-pressed="false"/g).length, 3);
      assert.equal(initial.html.match(/data-surface="draft"/g).length, 3);
      assert.equal(initial.html.match(/class="card-hint"/g).length, 1);
      assert.match(initial.html, /class="card-hint">[^<]*(?:\+4|多 4|poison|毒)/);
      assert.match(initial.html, /class="cost" data-cost="0">0/);
      assert.equal(initial.html.match(/炉裙|Slag Apron/g).length, 1);
      assert.equal(initial.actions['relic-detail'].value, 'slag-apron');
      assert.doesNotMatch(initial.html, /data-arc-notice|data-arc-action="more"|data-arc-draft-preview/);
      assert.deepEqual([...initial.html.matchAll(/data-arc-choice-key="([^"]+)"/g)].map(m => m[1]), view.choices.map(c => c.key));
      for (const [i, { key }] of view.choices.slice(0, 3).entries()) {
        flow.selectedKey = key;
        const { html, actions } = paint();
        assert.equal(html.match(/aria-pressed="true"/g).length, 1);
        assert.match(html, /arc-stage-check/);
        assert.ok(html.includes(flow.faces[key].rules));
        const n = flow.comparison[key].copies;
        assert.ok(html.includes(n + ' → ' + (n + 1)));
        for (const id of ['draft-select', 'draft-detail', 'draft-take']) {
          assert.deepEqual(actions[id === 'draft-select' ? id + '-' + (i + 1) : id], { kind: 'local', id, value: key });
        }
        assert.match(html, /<footer[^>]*>.*draft\/-\/-.*draft-take/s);
        assert.equal(actions['draft-skip'].kind, 'choice');
      }
    }
  }
});

test('disabled and missing candidates keep their original positions without padding or stale selection', () => {
  const { flow, view, paint } = projected(5);
  const [first, second, , skip] = view.choices;
  flow.selectedKey = first.key;
  flow.hintByKey[second.key] = 'Other hint';
  const choices = [{ ...first, enabled: false, reasonKey: 'alreadyOwned' }, second, skip];
  const screen = paint({ view: { ...view, choices } });
  assert.equal(screen.html.match(/data-surface="draft"/g).length, 2);
  assert.match(screen.html, /data-arc-reason="alreadyOwned"/);
  assert.doesNotMatch(screen.html, /Other hint|draft-select-1|draft-detail/);
  assert.equal(screen.actions['draft-select-2'].value, second.key);
  assert.equal(screen.actions['draft-take'], undefined);
  const empty = paint({ view: { ...view, choices: [skip] } });
  assert.doesNotMatch(empty.html, /data-surface="draft"/);
  assert.equal(empty.actions['draft-skip'].key, skip.key);
});

test('clear settlement names the lost reward and gives a read-only rank comparison for the Chisel', () => {
  for (const locale of ['zh-CN', 'en']) {
    const { flow, paint } = projected(64, locale, 'warrior', 'letter3');
    flow.selectedKey = 'draft/-/thousand-forge-chisel';
    const { html, actions } = paint();
    assert.match(html, locale === 'en' ? /Floor cleared.*Bring.*lose.*Rank 0.*11.*Next rank.*1st play 13/s :
      /本层结算.*带回.*跳过.*0 阶.*11.*下一阶.*首下 13/s);
    assert.match(html, /data-cost="2"/);
    assert.doesNotMatch(html, /data-arc-action="[^"]*upgrade|undefined|min\(/);
    assert.equal(actions['draft-take'].value, flow.selectedKey);
  }
});

test('relic gains deduplicate by id, mark stored items, and escape incoming copy throughout the draft', () => {
  const { flow, paint } = projected(5, 'zh-CN');
  const bad = '"><img src=x onerror=bad>';
  const first = { id: 'a', line: bad, stored: true };
  flow.relicLines = [first, first, { id: 'b', text: 'Second' }];
  flow.selectedKey = 'draft/-/grit';
  flow.faces[flow.selectedKey] = { name: bad, cost: null, rules: bad, keywords: [bad] };
  flow.hintByKey[flow.selectedKey] = bad;
  flow.route.position = bad;
  const { html } = paint();
  assert.match(html, /data-arc-relic-count="2".*已归仓.*\+1/s);
  assert.equal(html.match(/data-arc-action="relic-detail"/g).length, 1);
  assert.match(html, /data-unplayable.*不可打出/s);
  assert.doesNotMatch(html, /<img src=x|Second/);
  assert.match(html, /&quot;&gt;&lt;img/);
});

test('route and door facts follow public rows, quotes and reasons, and only a one-row step animates', () => {
  const { paint, flow, view } = projected(30);
  flow.route.motion = { from: 6, to: 7, pace: 'fast' };
  const screen = paint();
  assert.equal(screen.decision, 'doors');
  assert.match(screen.html, /data-arc-route data-arc-step="fast">F21 R7\/11 · 1\/2 seals · No core · Shop → Fight/);
  assert.match(screen.html, /data-arc-door-risk="normal".*14–18G.*data-arc-door-risk="elite".*38–50G \+ relic/s);
  flow.route.motion.from = 5;
  const [first, second] = view.choices;
  const blocked = paint({ view: { ...view, choices: [
    { ...first, args: { goldRange: [18, 24] }, enabled: false, reasonKey: 'wrongScene' }, second] } });
  assert.match(blocked.html, /18–24G.*data-arc-reason="wrongScene"/s);
  assert.doesNotMatch(blocked.html, /14–18G|data-arc-step/);
  assert.deepEqual(choiceActions(blocked).map(c => c.key), [second.key]);
  assert.match(projected(28, 'zh-CN').paint().html, /F21 R6\/11 · 印 1\/2.*data-arc-door-minigame/s);
});

test('shop quotes separate energy, price and competing purchases, including inaccessible merchandise', () => {
  const { view, paint, flow } = projected(22, 'en', 'warrior', 'shop');
  const before = paint();
  assert.doesNotMatch(before.html, /data-arc-stakes|data-surface="shop"/);
  flow.stakes = shopDelta({ gold: 30, price: 25, materialId: 'sealed-forge-core', materialPrice: 30, action: 'smith' });
  const open = paint({ local: { expanded: true } });
  assert.match(open.html, /Balance 30G.*Smithing leaves 5 G, 25 G short of the Sealed Forge Core/s);
  assert.match(open.html, /Affordable · 5 G left.*Affordable · 0 G left/s);
  assert.equal(open.html.match(/data-surface="shop"/g).length, 2);
  assert.match(open.html, /data-surface="shop".*data-cost="1".*Cost 50G.*Short 20 G.*Short 170 G/s);
  assert.equal(open.actions['choice-7'].key, 'observe/shop-counter/-');
  for (const screen of [before, open]) {
    assert.equal(screen.actions['choice-1'].key, 'smith/-/-');
    assert.equal(screen.actions['choice-2'].key, 'buy/good/-');
    assert.equal(screen.actions['shop-leave'].key, 'pass/-/-');
    assert.match(screen.html, /<footer[^>]*><button[^>]*shop-leave/);
  }
  flow.stakes = null;
  for (const reasonKey of ['soldOut', 'alreadyUsed', 'jobLocked', 'exclusive', 'no-target']) {
    const choices = [{ ...view.choices[0], enabled: false, reasonKey }, ...view.choices.slice(1)];
    const { html, actions } = paint({ view: { ...view, choices } });
    const row = html.match(/<li[^>]+data-arc-choice="smith[^]*?<\/li>/)[0];
    assert.ok(row.includes('data-arc-reason="' + reasonKey + '"'));
    assert.doesNotMatch(row, /Affordable|Short|data-arc-action/);
    assert.equal(actions['choice-1'], undefined);
  }
  assert.match(projected(18, 'zh-CN').paint().html, /余额 6G.*alreadyUsed.*差 24 G/s);
});

test('Bardin and Ironback show three bargains before expanding readers and keep the actual pass pinned', () => {
  for (const locale of ['en', 'zh-CN']) {
    const en = locale === 'en';
    for (const index of [16, 29]) {
      const { paint, view } = projected(index, locale);
      const { html, decision, actions } = paint();
      assert.equal(decision, 'event');
      assert.match(html, /data-arc-primary-count="3"/);
      if (index === 16) {
        assert.match(html, en ? /knee brace.*7 HP.*Upgrade one card.*60G.*Give one eligible relic.*Slag Apron/s :
          /护膝.*7 HP.*选一张强化.*60G.*交出一件合格遗物.*炉裙/s);
        assert.match(html, /data-arc-picker="native"/);
      } else {
        assert.match(html, en ? /under the slab.*7 HP.*Recover parts.*45G.*common card.*\+25G/s :
          /石板下.*7 HP.*找回备件.*45G.*普通牌.*\+25G/s);
      }
      assert.match(html, /data-arc-reason="notEnoughGold"/);
      assert.doesNotMatch(html, /Free|免费|Short 0|差 0|talk\/|attack\/|observe\//);
      assert.equal(actions['choice-2'], undefined);
      const open = paint({ local: { dialog: 'more' } });
      assert.match(open.html, /data-arc-more="open".*talk\/.*attack\/[^>]*data-arc-confirm="true".*observe\//s);
      for (const screen of [open, { html, actions }]) {
        assert.match(screen.html, /<footer[^>]*><button[^>]*data-arc-action="event-leave"/);
        assert.deepEqual(screen.actions['event-leave'], { kind: 'choice', key: 'pass/-/-' });
      }
      for (const patch of [{ scene: 'district' }, { scene: 'revisit' }, { pending: { kind: 'contract' } },
        { choices: view.choices.filter(c => c.key !== 'pass/-/-') }]) {
        assert.doesNotMatch(paint({ view: { ...view, ...patch } }).html, /event-leave/);
      }
    }
  }
});

test('campfire gives the HP result and tradeoff before resting, with a legal comparison and alternatives', () => {
  for (const locale of ['en', 'zh-CN']) {
    for (const index of [37, 44]) {
      const { flow, vm, view, paint } = projected(index, locale);
      const [heal, upgrade] = view.choices;
      const best = upgradeComparison({ deck: vm.view.deck, eligibleIds: upgrade.picker.ids, print: vm.print, locale });
      flow.rest = { before: vm.view.hp, after: vm.view.maxHP, key: heal.key, heal: heal.args.heal, best };
      flow.comparison = index === 37 ? best : null;
      const { decision, html, actions } = paint();
      assert.equal(decision, 'rest');
      assert.match(html, /data-arc-campfire><svg/);
      assert.match(html, index === 37 ? /(?:Rest|休整) \+11 HP · 69 → 80/ :
        /(?:Full|已满) 80 → 80 · (?:Rest and move on|休整并前进)/);
      assert.match(html, /(?:Skips upgrade this stop|本次放弃强化).*data-arc-choice-key="rest\/-\/-"/s);
      assert.match(html, /data-arc-choice-key="rest\/-\/upgrade".*data-arc-picker="card".*data-arc-comparison/s);
      assert.ok(html.includes(best.deltaText));
      assert.deepEqual(actions['choice-1'], { kind: 'choice', key: heal.key });
      assert.ok(choiceActions({ actions }).some(c => c.key === 'pass/-/-'));
      if (index === 44) assert.match(html, /data-arc-choice-key="work\/-\/-"/);
      assert.match(paint({ local: { expanded: true } }).html, /observe\/rest-bench/);
    }
  }
});

test('null flow retains legacy decisions and action paths, without structural filler in either locale', () => {
  for (const locale of ['en', 'zh']) {
    for (const name of STAGE_CASES) {
      const legacy = render(name, locale);
      assert.deepEqual(render(name, locale, { flow: null }), legacy);
      assert.doesNotMatch(legacy.html, /先列出?两项|说明何时|代价 免费|Cost Free|Each door shows|Two clear choices|Choose one card to keep/);
    }
  }
  const endpoint = arcStage({ view: f0, copy: storyCopy, formatItem: id => ({ name: id }), flow: { route: 'F21 R11/11' } });
  assert.equal(endpoint.decision, 'endpoint');
  assert.equal(endpoint.actions['endpoint-duel'].key, 'duel/colossus/-');
  assert.equal(endpoint.actions['endpoint-freight'].key, freight.key);
  assert.doesNotMatch(endpoint.html, /event-leave|shop-leave/);
});
