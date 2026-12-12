import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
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
  assert.match(screen.html, /data-arc-reason="stamps">还缺 1 枚胜印（1\/2）/);
  assert.match(screen.html, /data-arc-reason="material">缺少材料：炉渣/);
  assert.match(screen.html, /data-arc-action="endpoint-duel"/);
  assert.ok(!choiceActions(screen).some(action => action.key === 'verb/-/deliver'));
  const deliver = screen.html.match(/<button[^>]*data-arc-endpoint-action="deliver"[^>]*>/)?.[0] ?? '';
  assert.match(deliver, /aria-disabled="true"/);
  assert.doesNotMatch(deliver, /data-arc-action=/);
  // Once both conditions hold, the deliver button becomes a real mapped action.
  const ready = stageCase('endpoint');
  ready.view.contract = { ...ready.view.contract, stamps: [5, 7], material: true, canDeliver: true };
  ready.view.choices[1] = { ...ready.view.choices[1], enabled: true, reasonKey: null };
  const open = arcStage({ ...ready, copy: fixtureCopy, formatItem: fixtureItem });
  assert.match(open.html, /data-arc-reason="stamps">胜印已齐（2\/2）/);
  assert.match(open.html, /data-arc-reason="material">材料已备：炉渣/);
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
    assert.ok(selector.includes('[data-arc]'), `Unscoped selector: ${selector}`);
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
    assert.match(draft, en ? />Clear Draft<.*Choose one card/s : />通层选牌<.*选择一张牌/s);
    assert.doesNotMatch(draft, />(Event|事件)</);
    assert.match(render('relic', locale).html, en ? /Rules: <\/span>/ : /规则：<\/span>/);
    assert.match(render('deploy', locale).html, en ? /Last step: <\/span>/ : /上一步结果：<\/span>/);
  }
});
