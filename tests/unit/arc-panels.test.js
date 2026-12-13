import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { arc } from '../../src/ui/arc-link.js';
import { legacyIntent, legacyModel } from '../../src/ui/arc-legacy.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';
import { arcPanel, keepsakeMarkup, arcText, PANEL_NAMES, setRecallIntent } from '../../src/ui/arc-panels.js';
import { panelCase, campaignId, revision, seed, STATES } from '../fixtures/arc-panels.mjs';

const CSS = readFileSync(new URL('../../src/ui/styles/arc-panels.css', import.meta.url), 'utf8');
const panel = (name, extra = {}) => arcPanel({ name, ...panelCase('fight'), ...extra });
const actionsOf = screen => Object.values(screen.actions);
const markup = screen => screen.html;

test('exports the eight frozen panel names and rejects anything else', () => {
  assert.deepEqual([...PANEL_NAMES].sort(), ['advanced', 'journey', 'legacy', 'letter', 'pause', 'recall', 'refit', 'start']);
  for (const name of ['unknown', '', '__proto__', 'Start']) {
    assert.throws(() => arcPanel({ name, ...panelCase('fight') }), /Unknown arc panel/);
  }
  assert.throws(() => arcPanel(), /Unknown arc panel/);
});

test('only start and advanced allow a missing view on an empty save', () => {
  for (const name of ['start', 'advanced']) {
    const screen = arcPanel({ name, view: null, local: null, locale: 'zh' });
    assert.equal(typeof screen.html, 'string');
    assert.deepEqual(screen.vm, null);
  }
  for (const name of ['pause', 'journey', 'legacy', 'refit', 'letter']) {
    assert.throws(() => arcPanel({ name, view: null, local: null, locale: 'zh' }), /requires a view/);
  }
  assert.throws(() => arcPanel({ name: 'recall', view: null, local: null, locale: 'zh' }), /requires a view/);
  // A recall view without a recall projection is a caller error too.
  // A recall view without a recall projection is a caller error too.
  assert.throws(() => arcPanel({ name: 'recall', view: { ...panelCase('fight').view, recall: null }, local: null, locale: 'zh' }),
    /requires an active recall projection/);
  assert.throws(() => arcPanel({ name: 'letter', view: { ...panelCase('fight').view, letter: null }, local: null, locale: 'zh' }),
    /requires a letter projection/);
});

test('every root wrapper carries [data-arc] and vm is always null', () => {
  for (const name of PANEL_NAMES) {
    const screen = arcPanel({ name, ...panelCase(name === 'start' ? 'start' : name === 'advanced' ? 'advanced' : name) , locale: 'zh' });
    assert.match(screen.html, /^<div data-arc="/);
    assert.ok(screen.html.includes(`data-arc="${name}"`), name);
    assert.equal(screen.vm, null);
  }
});

test('every interactive control maps to a unique action and local IDs are the frozen set', () => {
  const allowed = new Set(['advanced', 'more', 'pause', 'resume', 'recall', 'cancel', 'camp', 'tavern', 'sandbox',
    'seed', 'principal', 'select-card', 'select-slot', 'unpair', 'keep', 'drop', 'journey', 'legacy-edit', 'memory-open', 'memory-close']);
  for (const { state, panel: name, case: caseName } of STATES) {
    const screen = arcPanel({ name, ...panelCase(caseName, 'en') });
    const keys = new Set();
    for (const match of screen.html.matchAll(/data-arc-action="([^"]+)"/g)) {
      assert.ok(!keys.has(match[1]), `${state}: duplicate key ${match[1]}`);
      keys.add(match[1]);
      assert.ok(screen.actions[match[1]], `${state}: ${match[1]} has no action`);
    }
    for (const [key, action] of Object.entries(screen.actions)) {
      if (action.kind === 'local') assert.ok(allowed.has(action.id), `${state}: local ${action.id} not frozen`);
    }
  }
});

test('start renders two side-by-side jobs, each with its own primary CTA', () => {
  const screen = arcPanel({ name: 'start', view: null, locale: 'zh' });
  assert.match(screen.html, /data-arc="start"/);
  assert.match(screen.html, /data-arc-job="warrior"/);
  assert.match(screen.html, /data-arc-job="rogue"/);
  assert.match(screen.html, /力量让每一击更重/);
  assert.match(screen.html, /用虚弱拖回合，让毒发作/);
  assert.match(screen.html, /进入炉口/);
  const starts = actionsOf(screen).filter(action => action.kind === 'start');
  assert.deepEqual(starts.map(action => action.job), ['warrior', 'rogue']);
  const primaries = [...screen.html.matchAll(/class="arc-control arc-cta arc-primary" data-arc-action="([^"]+)"/g)];
  assert.equal(primaries.length, 2);
  // Each primary maps to a start action of the matching job.
  for (const [, key] of primaries) assert.equal(screen.actions[key].kind, 'start');
  // Secondary navigation keeps camp, tavern and sandbox reachable.
  assert.match(screen.html, /href="\.\/worlds\.html#camp"/);
  assert.match(screen.html, /href="\.\/tavern\.html"/);
  assert.match(screen.html, /href="\.\/custom\.html#sandbox"/);
  assert.ok(actionsOf(screen).some(action => action.kind === 'local' && action.id === 'advanced'));
  const en = arcPanel({ name: 'start', view: null, locale: 'en' });
  assert.match(en.html, /Enter Kiln Mouth/);
  assert.match(en.html, /Strength makes every strike heavier/);
});

const EXAMPLE_JOBS = [
  { job: 'warrior', label: ['示例', 'Example'], action: ['力量 +2 · 双斩', '+2 STR · Twin Cut'],
    formula: ['4×2 → 6×2', '4×2 → 6×2'] },
  { job: 'rogue', label: ['示例', 'Example'], action: ['烟步 · 7 甲', 'Smoke Step · 7 Block'],
    formula: ['8 → 6 · 全挡', '8 → 6 · Block all'] },
];

test('start teaches both jobs with a marked three-line example box', () => {
  for (const locale of ['zh-CN', 'en']) {
    const screen = arcPanel({ name: 'start', view: null, locale });
    const boxes = [...screen.html.matchAll(/<div class="arc-job-example" data-arc-example="([^"]+)">([\s\S]*?)<\/div>/g)];
    assert.deepEqual(boxes.map(([, job]) => job), ['warrior', 'rogue'], `${locale}: both jobs carry an example box`);
    for (const [, job, body] of boxes) {
      const copy = EXAMPLE_JOBS.find(entry => entry.job === job);
      const line = key => [...body.matchAll(new RegExp(`<p class="arc-example-${key}"[^>]*>([\\s\\S]*?)</p>`, 'g'))]
        .map(([, text]) => text.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
      // Line one is an explicit illustrative label, line two the action, line three the bold formula.
      assert.deepEqual(line('label'), [copy.label[locale === 'en' ? 1 : 0]], `${locale} ${job}: label`);
      assert.deepEqual(line('action'), [copy.action[locale === 'en' ? 1 : 0]], `${locale} ${job}: action`);
      assert.deepEqual(line('formula'), [copy.formula[locale === 'en' ? 1 : 0]], `${locale} ${job}: formula`);
      assert.match(body, /<p class="arc-example-action"><svg class="arc-example-icon" viewBox="0 0 16 16" aria-hidden="true"/,
        `${locale} ${job}: the action line keeps a decorative, hidden icon`);
    }
    // One label per card, in the locale's own words; the Chinese job name stays 盗贼.
    assert.equal((screen.html.match(/示例/g) ?? []).length, locale === 'en' ? 0 : 2, `${locale}: 示例 count`);
    assert.equal((screen.html.match(/Example/g) ?? []).length, locale === 'en' ? 2 : 0, `${locale}: Example count`);
    assert.match(screen.html, locale === 'en' ? /<h2 class="arc-job-name">Rogue<\/h2>/ : /<h2 class="arc-job-name">盗贼<\/h2>/);
    assert.doesNotMatch(screen.html, /现在可打|playable now|可立即游玩/i);
    // The warrior formula must not be attributed to an upgraded Twin Cut.
    assert.doesNotMatch(screen.html, /双斩\+|Twin Cut\+/);
  }
  assert.equal(arcText('exampleLabel', 'zh-CN'), '示例');
  assert.equal(arcText('exampleLabel', 'en'), 'Example');
  assert.equal(arcText('warriorExample', 'zh-CN'), '力量 +2 · 双斩');
  assert.equal(arcText('warriorExample', 'en'), '+2 STR · Twin Cut');
  assert.equal(arcText('warriorFormula', 'en'), '4×2 → 6×2');
  assert.equal(arcText('rogueExample', 'zh-CN'), '烟步 · 7 甲');
  assert.equal(arcText('rogueExample', 'en'), 'Smoke Step · 7 Block');
  assert.equal(arcText('rogueFormula', 'zh-CN'), '8 → 6 · 全挡');
  assert.equal(arcText('rogueFormula', 'en'), '8 → 6 · Block all');
});

test('start example boxes are inert: no nested controls, ids or tab stops', () => {
  for (const locale of ['zh-CN', 'en']) {
    const screen = arcPanel({ name: 'start', view: null, locale });
    const boxes = [...screen.html.matchAll(/<div class="arc-job-example"[\s\S]*?<\/div>/g)].map(([box]) => box);
    assert.equal(boxes.length, 2);
    for (const box of boxes) {
      assert.doesNotMatch(box, /<button\b|<a\b|tabindex|data-arc-action|href=/);
      assert.doesNotMatch(box, /\sid="[^"]+"/);
      // Every SVG is decorative and id-free so the two cards cannot collide.
      for (const [tag] of box.matchAll(/<svg\b[^>]*>/g)) assert.match(tag, /aria-hidden="true"/);
      assert.doesNotMatch(box, /\sid=|url\(#|xlink:href="#/);
      // Any entity in the box text is escaped, never raw markup.
      assert.doesNotMatch(box, /<img|onerror=|<script/i);
    }
    // The example box sits between the role copy and the entry button.
    assert.match(screen.html, /class="arc-job-example"[\s\S]*?class="arc-control arc-cta arc-primary"/);
    // Both entry CTAs survive untouched.
    const primaries = [...screen.html.matchAll(/class="arc-control arc-cta arc-primary" data-arc-action="([^"]+)"/g)];
    assert.equal(primaries.length, 2);
    for (const [, key] of primaries) assert.equal(screen.actions[key].kind, 'start');
  }
});

test('start honours the persona for both standees', () => {
  const female = arcPanel({ name: 'start', view: null, locale: 'en', persona: 'female' });
  assert.match(female.html, /data-arc-persona="female"/);
  assert.match(female.html, /traveler-female-warrior\.webp/);
  assert.match(female.html, /traveler-female-rogue\.webp/);
  const male = arcPanel({ name: 'start', view: null, locale: 'en', persona: 'male' });
  assert.match(male.html, /traveler-male-warrior\.webp/);
  const coerced = arcPanel({ name: 'start', view: null, locale: 'en', persona: 'nonsense' });
  assert.match(coerced.html, /data-arc-persona="male"/);
});

test('advanced explains missing assets on an empty save and only expands when asked', () => {
  const collapsed = arcPanel({ name: 'start', view: null, locale: 'zh', local: { advanced: false } });
  assert.doesNotMatch(collapsed.html, /data-arc-expanded="true"/);
  const expanded = arcPanel({ name: 'advanced', view: null, locale: 'zh', local: { ...panelCase('advanced').local } });
  assert.match(expanded.html, /data-arc-expanded="true"/);
  assert.match(expanded.html, /空档：还没有可携带的升级基础牌/);
  const actions = actionsOf(expanded);
  assert.ok(actions.some(action => action.kind === 'local' && action.id === 'seed'));
  assert.ok(actions.some(action => action.kind === 'local' && action.id === 'principal'));
  // Seed and principal are controlled inputs, never stamps.
  assert.doesNotMatch(expanded.html, /confirmed="true"/);
});

test('pause offers resume and camp but emits no settlement command', () => {
  const screen = arcPanel({ name: 'pause', ...panelCase('fight'), locale: 'zh' });
  assert.match(screen.html, /原样保留这手牌，回来继续/);
  const actions = actionsOf(screen);
  assert.deepEqual(actions.map(action => action.id).sort(), ['camp', 'resume']);
  assert.ok(actions.every(action => action.kind === 'local'));
  assert.ok(!actions.some(action => action.id === 'recall'));
  assert.doesNotMatch(screen.html, /type="ARC"/);
});

test('recall distinguishes lostGold 0 from non-zero and shows each warning', () => {
  const safe = arcPanel({ name: 'recall', ...panelCase('recall-safe'), locale: 'en' });
  assert.match(safe.html, /data-arc-lost="0"/);
  assert.match(safe.html, /Gold lost<\/dt><dd>0G/);
  assert.doesNotMatch(safe.html, /data-arc-warning="emergency"/);

  const fight = arcPanel({ name: 'recall', ...panelCase('recall-fight'), locale: 'en' });
  assert.match(fight.html, /data-arc-lost="35"/);
  assert.match(fight.html, /Gold lost<\/dt><dd>35G/);
  assert.match(fight.html, /data-arc-warning="emergency"/);

  const mine = arcPanel({ name: 'recall', ...panelCase('recall-minigame'), locale: 'en' });
  assert.match(mine.html, /data-arc-warning="minigame"/);
  // Recall surfaces principal, returned gold, keep cap, HP and next stops.
  for (const token of [/data-arc-principal>40</, /data-arc-returned>60</, /Keep cap<\/dt><dd>1\/2/, /HP after first aid/,
    /F22 · Row 1/, /Stored automatically/]) assert.match(safe.html, token);
});

test('recall applies explicit requests in order, including repeated requests at capacity', () => {
  const eligible = Object.freeze(['a', 'b']);
  let kept = [];
  function step(cap, id, desired, expected, reason = null) {
    const result = setRecallIntent(Object.freeze(kept), eligible, cap, id, desired);
    assert.notEqual(result.keptIds, kept);
    assert.deepEqual(result, { keptIds: expected, reason });
    kept = result.keptIds;
  }
  step(1, 'a', 'drop', []);
  step(1, 'a', 'drop', []);
  step(1, 'a', 'keep', ['a']);
  step(1, 'a', 'keep', ['a']);
  step(1, 'b', 'keep', ['a'], 'full');
  step(1, 'a', 'drop', []);
  step(1, 'b', 'keep', ['b']);
  step(1, 'a', 'drop', ['b']);
  step(2, 'a', 'keep', ['b', 'a']);
  step(2, 'b', 'drop', ['a']);
  step(2, 'x', 'keep', ['a'], 'ineligible');
  step(2, 'a', 'drop', []);
  step(0, 'b', 'keep', [], 'full');
  step(0, 'b', 'drop', []);
});

test('invalid recall input precedes both capacity and idempotence', () => {
  for (const [kept, eligible, cap, id = 'a', desired = 'keep'] of [
    [null, ['a'], 1], [['a'], null, 1], [['a'], ['a', 'a'], 1], [['a', 'a'], ['a'], 2],
    [['x'], ['a'], 1, 'a', 'drop'], [['a'], ['a'], 0], [['a'], ['a'], 1, 'x'],
    [['a'], ['a'], 1, 'a', 'toggle'], [[1], ['a'], 1], [[], ['a', 1], 1],
    [[], ['a', ''], 1], [[], Array(1), 1], [[], ['a'], 0, null, 'drop'],
    ...[-1, 0.5, '1', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].map(n => [[], ['a'], n]),
  ]) {
    const result = setRecallIntent(Object.freeze(kept), Object.freeze(eligible), cap, id, desired);
    assert.notEqual(result.keptIds, kept);
    assert.deepEqual(result, { keptIds: kept ?? [], reason: 'ineligible' });
  }
});

test('recall registers explicit keep/drop pairs with keyboard-accessible pressed states', () => {
  const { html, actions } = arcPanel({ name: 'recall', ...panelCase('recall-safe', 'en') });
  assert.deepEqual(actions, {
    'keep-0': { kind: 'local', id: 'keep', value: 'spoil:a' },
    'discard-0': { kind: 'local', id: 'drop', value: 'spoil:a' },
    'keep-1': { kind: 'local', id: 'keep', value: 'spoil:b' },
    'discard-1': { kind: 'local', id: 'drop', value: 'spoil:b' },
    'cancel-recall': { kind: 'local', id: 'cancel' },
    'confirm-recall': { kind: 'local', id: 'recall' },
  });
  const rows = [...html.matchAll(/data-arc-spoil="([^"]+)"><div [^>]*role="group" aria-label="([^"]+)">([\s\S]*?)<\/div>/g)];
  assert.deepEqual(rows.map(row => row.slice(1, 3)), [['spoil:a', 'Twin Cut+'], ['spoil:b', 'Grit']]);
  rows.forEach(([, id, , row], i) => {
    const buttons = [...row.matchAll(/<button type="button"[^>]*data-arc-action="([^"]+)" data-arc-value="([^"]+)" aria-pressed="(true|false)"/g)];
    assert.deepEqual(buttons.map(button => button.slice(1)), [
      [`keep-${i}`, id, String(i === 0)], [`discard-${i}`, id, String(i !== 0)],
    ]);
    assert.doesNotMatch(row, /disabled|tabindex/);
  });
  assert.match(html, /<h1 [^>]*tabindex="-1"/);
  assert.match(html, /data-arc-recall-scroll>[\s\S]*data-arc-recall-warning>[\s\S]*<footer[\s\S]*cancel-recall[\s\S]*confirm-recall/);
  assert.match(html, /F23 · Row 2 · door 2/);
  assert.match(html, /Keep Twin Cut\+<\/span> · Drop 1/);
  assert.match(html, /Stored automatically · 1/);
});

test('recall feedback uses ordered, numbered, once-escaped names in both languages', () => {
  for (const locale of ['zh-CN', 'en']) {
    const data = panelCase('recall-safe', locale);
    const en = locale === 'en';
    data.local.recallReason = 'full';
    data.view.recall.keepCap = 1;
    data.labels.spoils['spoil:a'] = en ? 'Slag Apron' : '炉裙';
    const render = () => arcPanel({ name: 'recall', ...data, locale }).html;
    assert.match(render(), en ? /Full\. Drop Slag Apron to swap\./ : /已满，先放弃炉裙才能换一件/);
    data.view.recall.keepCap = 2;
    data.local.keptIds = ['spoil:b', 'spoil:a'];
    data.labels.spoils = { 'spoil:a': '<A&B>', 'spoil:b': '<A&B>' };
    const html = render();
    assert.match(html, /&lt;A&amp;B&gt; #2(?:、|, )&lt;A&amp;B&gt; #1/);
    assert.doesNotMatch(html, /<A&B>|&amp;lt;|&amp;amp;/);
    assert.match(html, /<details><summary>.*2<\/summary>.*#2.*#1<\/details>/);
    assert.match(html, /<footer[\s\S]*?2.*#2<\/span> · .*0/);
    data.local.recallReason = 'ineligible';
    assert.match(render(), en ? /Selection unavailable/ : /选择已失效/);
  }
});

test('zero slots list lost items without controls, and zero gold never obscures emergency loss', () => {
  const data = panelCase('recall-fight', 'en');
  Object.assign(data.view.recall, { keepCap: 0, lostGold: 0, next: [] });
  const { html, actions } = arcPanel({ name: 'recall', ...data });
  assert.deepEqual(Object.keys(actions), ['cancel-recall', 'confirm-recall']);
  assert.doesNotMatch(html, /aria-pressed|Nothing is lost|safe|free/i);
  assert.match(html, /data-arc-recall-warning><p .*Emergency recall/);
  assert.match(html, /Items lost · 1[\s\S]*Twin Cut\+/);
  assert.match(html, /Keep 0<\/span> · Drop 1/);
  assert.match(html, /Next stops<\/strong> · Unknown/);
  Object.assign(data.view.recall, { eligibleIds: [], next: undefined });
  const empty = arcPanel({ name: 'recall', ...data, locale: 'zh' }).html;
  assert.match(empty, /未知/);
  assert.match(empty, /没有需要取舍/);
  assert.match(empty, /保留 0<\/span> · 放弃 0 件/);
});

test('journey previews position, escort, stops and recall loss, with only a back action without a quote', () => {
  const { actions, html } = arcPanel({ name: 'journey', ...panelCase('recall-safe', 'en') });
  assert.deepEqual(actions, { recall: { kind: 'local', id: 'recall' }, 'cancel-journey': { kind: 'local', id: 'cancel' } });
  for (const text of ['F21 · Row 3', 'Escort 1/2', 'F23 · Row 2 · door 2', 'Temporary recall', 'Gold lost 0G',
    'Review recall', 'Back to run']) assert.ok(html.includes(text), text);
  const fight = arcPanel({ name: 'journey', ...panelCase('recall-fight') });
  assert.match(fight.html, /紧急召回 · 失去金币 35G/);
  assert.match(fight.html, /查看召回代价/);
  const unavailable = panel('journey');
  assert.deepEqual(unavailable.actions, { 'cancel-journey': { kind: 'local', id: 'cancel' } });
  assert.doesNotMatch(unavailable.html, /查看召回代价/);
  assert.match(unavailable.html, /返回冒险/);
});

test('without flow the earlier presenter retains paired controls, caps at two pairs and rejects duplicate ids or slots', () => {
  const screen = arcPanel({ name: 'legacy', ...panelCase('legacy-two'), locale: 'en' });
  assert.match(screen.html, /data-arc="legacy"/);
  assert.equal(arcText('selectedCount', 'en', 2, 2), 'Selected 2 of 2.');
  // With two pairs already selected, the submit intent carries exactly those pairs.
  const submit = actionsOf(screen).find(action => action.kind === 'submit' && action.intent.op === 'legacy');
  assert.deepEqual(submit.intent.pairs, [{ id: 'card-11', slotId: 'card-1' }, { id: 'card-12', slotId: 'card-2' }]);
  // Reasons are rendered, not interactive.
  assert.doesNotMatch(screen.html, /type="ARC"\s+confirmed/);

  const fewer = panelCase('legacy');
  fewer.view.legacy.cards = [fewer.view.legacy.cards[0]];
  const thin = arcPanel({ name: 'legacy', ...fewer, locale: 'en' });
  assert.match(thin.html, /Fewer than two legal cards are available/);

  const none = panelCase('legacy');
  none.view.legacy.cards = [];
  const empty = arcPanel({ name: 'legacy', ...none, locale: 'en' });
  assert.match(empty.html, /No legal original card to carry over/);
  const skip = actionsOf(empty).find(action => action.kind === 'submit');
  assert.deepEqual(skip.intent.pairs, [], 'skip submits an empty pair list');
});

test('legacy marks a paired card and slot so they cannot be picked twice', () => {
  const handler = (() => {
    const viewSource = panelCase('legacy-two').view;
    return { ...panelCase('legacy-two'), view: viewSource };
  })();
  const screen = arcPanel({ name: 'legacy', ...handler, locale: 'en' });
  // Paired cards surface the unpair action, not select-card.
  const cardActions = actionsOf(screen).filter(action => action.kind === 'local' && action.id === 'select-card');
  const unpairActions = actionsOf(screen).filter(action => action.kind === 'local' && action.id === 'unpair');
  assert.equal(cardActions.length, 0);
  assert.deepEqual(unpairActions.map(action => action.value).sort(), ['card-11', 'card-12']);
  // Slots paired with those cards are disabled.
  assert.match(screen.html, /data-arc-slot="card-1"[\s\S]*?aria-disabled="true"/);
});

test('refit offers the rivet choice or a decline', () => {
  const screen = arcPanel({ name: 'refit', ...panelCase('refit'), locale: 'zh' });
  assert.match(screen.html, /巴林的护膝铆钉/);
  assert.match(screen.html, /本层每战首次打出 \+3 甲/);
  const submits = actionsOf(screen).filter(action => action.kind === 'submit');
  assert.deepEqual(submits.map(action => action.intent.id).sort(), [null, 'card-11'].sort());
  assert.ok(submits.every(action => action.intent.op === 'refit'));
});

test('HTML escaping protects every interpolation', () => {
  const hostile = panelCase('legacy');
  hostile.view.legacy.cards = [{ id: '"><script>alert(1)</script>', cardId: '<img src=x onerror=alert(1)>', upgraded: false, forgeRank: 0 }];
  hostile.view.legacy.slots = [{ id: 'x', cardId: '"><b>', upgraded: false, forgeRank: 0 }];
  for (const group of ['cards', 'slots']) {
    const face = hostile.view.legacy[group][0];
    hostile.labels[group][face.id] = face.cardId;
  }
  const screen = arcPanel({ name: 'legacy', ...hostile, locale: 'en' });
  assert.doesNotMatch(screen.html, /<script>/);
  assert.doesNotMatch(screen.html, /<img src=x/);
  assert.doesNotMatch(screen.html, /<b>/);
  assert.match(screen.html, /&lt;img src=x onerror=alert\(1\)&gt;/);

  const recall = panelCase('recall-safe');
  recall.view.recall.eligibleIds = ['"><svg onload=alert(1)>'];
  const escaped = arcPanel({ name: 'recall', ...recall, locale: 'en' });
  assert.doesNotMatch(escaped.html, /<svg onload/);
  assert.match(escaped.html, /&quot;&gt;&lt;svg onload=alert\(1\)&gt;/);

  const seedCase = panelCase('advanced');
  seedCase.local.seed = '"><script>bad()</script>';
  const seedScreen = arcPanel({ name: 'advanced', ...seedCase, locale: 'en' });
  assert.doesNotMatch(seedScreen.html, /<script>bad/);
});

test('unknown copy keys fail loudly', () => {
  assert.throws(() => arcText('definitelyNotAKey', 'zh'), /Unknown arc-panels copy key/);
  assert.throws(() => arcText('startTitle', 'fr'), /Unknown arc-panels (copy key|locale)/);
  assert.equal(arcText('startTitle', 'en'), 'Choose your Traveler');
  assert.equal(arcText('startTitle', 'zh-CN'), '选择你的旅人');
});

test('panelCase covers empty/legacy/recall/letter/fight with the shared fixture identity', () => {
  assert.equal(campaignId, 'arc-fixture');
  assert.equal(seed, 0);
  assert.equal(revision, 12);
  assert.equal(panelCase('empty').view, null);
  for (const name of ['legacy', 'recall', 'letter', 'fight']) {
    const config = panelCase(name);
    assert.equal(config.view.campaignId, 'arc-fixture');
    assert.equal(config.view.revision, 12);
    assert.equal(config.view.job, 'warrior');
    assert.ok(['zh', 'en'].includes(config.locale));
  }
  const legacy = panelCase('legacy').view;
  assert.deepEqual(legacy.legacy.cards.map(card => card.cardId), ['grit', 'twin-cut']);
  assert.ok(legacy.legacy.cards[0].upgraded);
  const contract = panelCase('recall').view.contract;
  assert.deepEqual(contract.stamps, [5]);
  assert.equal(contract.accepted, true);
  assert.equal(contract.material, false);
});

test('CSS is strictly scoped under [data-arc] and exposes custom properties', () => {
  for (const line of CSS.split('\n')) {
    const selector = line.trim();
    if (!selector || selector.startsWith('/*') || selector.startsWith('*') || selector.startsWith('@') ||
        selector.startsWith('}') || /^[a-z-]+\s*:/.test(selector) || selector.startsWith('--')) continue;
    if (!selector.endsWith('{')) continue;
    assert.ok(selector.includes('[data-arc]'), `Unscoped selector: ${selector}`);
  }
  for (const token of ['--arc-bg', '--arc-surface', '--arc-accent', '--arc-text', '--arc-line', '--arc-panel', '--arc-radius']) {
    assert.ok(CSS.includes(token), `Missing reusable token ${token}`);
  }
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\)/);
});

test('interactive controls keep the Spec §6.4 5px hit corner radius', () => {
  // A 12px corner pushes the 3px-inset diagonal point (distance 12.73px) outside
  // the control, so every clickable button/link must use the 5px hit radius.
  const rule = CSS.match(/\[data-arc\] \.arc-control \{[^}]*\}/)?.[0] ?? '';
  assert.match(rule, /border-radius: 5px;/, 'arc-control must use a 5px corner radius');
  assert.doesNotMatch(rule, /border-radius: var\(--arc-radius\)/, 'arc-control must not inherit the 12px card radius');
  // The 12px card aesthetic survives for non-interactive frames.
  assert.match(CSS, /--arc-radius: 12px;/);
});

test('the start panel keeps a compact first-screen rhythm scoped to itself', () => {
  // 360x640 at 125% text scale must still fit the whole start panel, so the
  // vertical rhythm is tightened strictly under [data-arc="start"].
  const startRules = CSS.split('\n').filter(line => line.includes('[data-arc][data-arc="start"]'));
  assert.ok(startRules.some(rule => /\.arc-job-example \{[^}]*height: 88px; padding: 4px 6px;/.test(rule)),
    'start example box is 88px with tight padding');
  assert.ok(startRules.some(rule => /\.arc-standee \{ height: clamp\(78px, 18cqh, 168px\);/.test(rule)),
    'start standee has a shorter clamp');
  assert.ok(startRules.some(rule => /\.arc-job \{ padding: 8px; gap: 4px;/.test(rule)),
    'start job card is compact');
  // The compact declarations must never leak to the base (non-start) selectors.
  for (const declaration of ['height: clamp(78px, 18cqh, 168px)', 'height: 88px; padding: 4px 6px', 'padding: 8px; gap: 4px']) {
    for (const line of CSS.split('\n')) {
      if (!line.includes(declaration)) continue;
      assert.ok(line.includes('[data-arc][data-arc="start"]'), `compact declaration must be start-scoped: ${line.trim()}`);
    }
  }
  // The example formula stays inside the Spec §6.4 14–16px key-number band.
  const formula = CSS.match(/\.arc-example-formula \{[^}]*\}/)?.[0] ?? '';
  const size = Number(formula.match(/font-size: (\d+)px/)?.[1]);
  assert.ok(size >= 14 && size <= 16, `formula font-size ${size}px is outside 14–16px`);
});

test('buttons use safe semantics and focusable controls are labelled', () => {
  for (const { panel: name, case: caseName } of STATES) {
    const screen = arcPanel({ name, ...panelCase(caseName, 'en') });
    for (const match of screen.html.matchAll(/<button\b([^>]*)>/g)) {
      assert.match(match[1], /type="button"/, `${name}: every button declares type=button`);
      assert.doesNotMatch(match[1], /tabindex="-1"/, `${name}: no control is removed from the tab order`);
    }
    // Every control exposes either visible text or an aria-label.
    for (const match of screen.html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
      const [, attrs, body] = match;
      const text = body.replace(/<[^>]+>/g, '').trim();
      assert.ok(text.length > 0 || /aria-label="[^"]+"/.test(attrs), `${name}: unlabelled button`);
    }
    // Primary CTAs always carry an explicit aria-label.
    for (const match of screen.html.matchAll(/class="arc-control arc-cta arc-primary"[^>]*>/g)) {
      assert.match(match[0], /aria-label="[^"]+"/);
    }
  }
});

test('warning banners announce themselves with role=alert', () => {
  for (const caseName of ['recall-fight', 'recall-minigame']) {
    const screen = arcPanel({ name: 'recall', ...panelCase(caseName, 'en') });
    assert.match(screen.html, /class="arc-warning" role="alert"/);
  }
  const safe = arcPanel({ name: 'recall', ...panelCase('recall-safe'), locale: 'en' });
  assert.doesNotMatch(safe.html, /role="alert"/);
});

test('legacy never offers a select action for an already-paired card or slot', () => {
  const first = { id: 'card-11', slotId: 'card-1' };
  const caseData = panelCase('legacy');
  caseData.local.pairs = [first];
  caseData.local.selectedId = 'card-12';
  const screen = arcPanel({ name: 'legacy', ...caseData, locale: 'en' });
  const selectCards = actionsOf(screen).filter(action => action.kind === 'local' && action.id === 'select-card');
  const selectSlots = actionsOf(screen).filter(action => action.kind === 'local' && action.id === 'select-slot');
  const unpair = actionsOf(screen).filter(action => action.kind === 'local' && action.id === 'unpair');
  assert.deepEqual(selectCards.map(action => action.value), ['card-12']);
  assert.deepEqual(unpair.map(action => action.value), ['card-11']);
  // card-1 is taken by the first pair, so only card-2 remains offered.
  assert.deepEqual(selectSlots.map(action => action.value), ['card-2']);
  // The paired slot is still visible but not actionable.
  assert.match(screen.html, /data-arc-slot="card-1"/);
  assert.doesNotMatch(screen.html, /data-arc-action="slot-card-1"/);
});

test('advanced seed and principal are controlled inputs carrying local action keys', () => {
  const screen = arcPanel({ name: 'advanced', ...panelCase('advanced'), locale: 'en' });
  const seed = screen.html.match(/<input[^>]*data-arc-action="seed"[^>]*>/)?.[0] ?? '';
  const principal = screen.html.match(/<input[^>]*data-arc-action="principal"[^>]*>/)?.[0] ?? '';
  assert.match(seed, /value="0"/);
  assert.match(principal, /value="40"/);
  assert.equal(screen.actions.seed.kind, 'local');
  assert.equal(screen.actions.seed.id, 'seed');
  assert.equal(screen.actions.seed.value, '0');
  assert.equal(screen.actions.principal.value, '40');
  // Out-of-range principal is clamped to the contract's 0..200 window.
  const clamped = panelCase('advanced');
  clamped.local.loadout.principal = 9999;
  const upper = arcPanel({ name: 'advanced', ...clamped, locale: 'en' });
  assert.equal(upper.actions.principal.value, '200');
});

test('recall tolerates negative lostGold by treating it as zero', () => {
  const caseData = panelCase('recall-safe');
  caseData.view.recall.lostGold = -5;
  const screen = arcPanel({ name: 'recall', ...caseData, locale: 'en' });
  assert.match(screen.html, /data-arc-lost="0"/);
  assert.match(screen.html, /Gold lost<\/dt><dd>0G/);
});

test('markup never emits a stamp, a settlement intent or a storage call', async () => {
  const source = readFileSync(new URL('../../src/ui/arc-panels.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /localStorage|sessionStorage|createArcStore|revision\s*:/);
  assert.doesNotMatch(source, /buildWith|stamp\s*\(/);
  for (const name of PANEL_NAMES) {
    const screen = arcPanel({ name, ...panelCase(name === 'start' ? 'start' : name === 'advanced' ? 'advanced' : name), locale: 'en' });
    assert.equal(screen.vm, null);
    // Pause and letter never submit; recall only offers a local confirm.
    if (name === 'pause') assert.ok(actionsOf(screen).every(action => action.kind === 'local'));
    if (name === 'recall') assert.ok(actionsOf(screen).every(action => action.kind === 'local'));
  }
});

test('localized panel labels include paired cards, stored loot and numbered duplicates', () => {
  for (const locale of ['zh', 'en']) {
    const en = locale === 'en';
    for (const [name, fixture] of [['legacy', 'legacy-two'], ['refit', 'refit'], ['recall', 'recall-safe']]) {
      const data = panelCase(fixture, locale);
      if (name === 'refit') data.labels.cards['card-12'] = data.labels.cards['card-11'];
      const text = arcPanel({ name, ...data }).html.replace(/<[^>]+>/g, ' ');
      assert.doesNotMatch(text, /tower:\d+|leg\s*\d+:spoil:|\bcard\s+\d+\b|\b(strike|defend|grit)\b|twin cut/);
      if (name === 'legacy') assert.match(text, en ? /Strike.*Grit\+.*Defend.*Twin Cut/s : /打击.*斗志\+.*防御.*双斩/s);
      if (name === 'refit') assert.match(text, en ? /Grit\+ #1.*Grit\+ #2/s : /斗志\+ #1.*斗志\+ #2/s);
      if (name === 'recall') assert.match(text, en ? /Twin Cut\+.*First Hammer/s : /双斩\+.*第一把锤/s);
    }
  }
});

test('unrelated flow data leaves E1 and E2 panels unchanged', () => {
  for (const name of ['start', 'advanced', 'pause', 'journey', 'recall', 'legacy']) {
    const data = { name, ...panelCase(name) };
    for (const flow of [null, Object.freeze({ memory: {}, faces: {} })]) {
      assert.deepEqual(arcPanel({ ...data, flow }), arcPanel(data));
    }
  }
});

function legacyScreen({ locale = 'en', chosenIds = [], replacements = [], page = 0, quote, extra = [], rivets } = {}) {
  const { view, labels } = panelCase('legacy-two', locale);
  const cards = [...view.legacy.cards, ...extra];
  const legacy = { ...view.legacy, cards, stamp: 'current' };
  const draft = { stamp: legacy.stamp, chosenIds, replacements, page };
  const model = legacyModel({ legacy, core: legacy.slots, draft, locale, rivets, quote });
  const faces = new Map([['group:card-11', { name: 'First', cost: 0 }], ['card-12', { name: 'Second', cost: null }]]);
  const screen = arcPanel({ name: 'legacy', view, labels, locale, flow: { legacy: model, faces } });
  return { ...screen, model, draft };
}

test('legacy registry matches absolute DOM edits and ignores engine examples', () => {
  const extra = [{ id: 'copy', cardId: 'grit', upgraded: true }, { id: 'third', cardId: 'strike' }];
  const empty = legacyScreen({ extra });
  assert.match(empty.html, /×2 · Selected 0/);
  assert.match(empty.html, /data-cost="0"/);
  assert.match(empty.html, /data-unplayable/);
  assert.equal(empty.html.match(/data-surface="legacy"/g).length, 2);
  assert.doesNotMatch(empty.html, /data-arc-slot|data-arc-action="legacy-submit"/);
  assert.deepEqual(empty.actions['legacy-skip'].intent, { type: 'ARC', op: 'legacy', pairs: [] });
  assert.equal(empty.actions['legacy-submit'], undefined);
  const partial = legacyScreen({ extra, chosenIds: ['card-11', 'copy'], replacements: ['strike'], page: 1 });
  assert.match(partial.html, /Replace 1 more/);
  assert.match(partial.html, /First\+ ×2/);
  assert.match(partial.html, /data-legacy-kind="keep"[^>]*disabled/);
  assert.doesNotMatch(partial.html, /data-arc-action="legacy-submit"/);
  const kinds = new Set();
  for (const { actions, html, model, draft } of [empty, partial]) {
    for (const [key, action] of Object.entries(actions)) {
      if (action.kind !== 'local') continue;
      assert.equal(action.id, 'legacy-edit');
      const button = [...html.matchAll(/<button [^>]*>/g)].find(([tag]) => tag.includes(`data-arc-action="${key}"`))[0];
      const value = action.value;
      kinds.add(value.kind);
      assert.match(button, /data-arc-local="legacy-edit"/);
      assert.ok(button.includes(`data-legacy-kind="${value.kind}"`));
      assert.ok(button.includes(`data-legacy-desired="${value.desired}"`));
      if (value.key) assert.ok(button.includes(`data-legacy-key="${value.key}"`));
      const next = legacyIntent(draft, value, model);
      assert.notEqual(next, draft);
      assert.equal(legacyIntent(next, value, model), next);
    }
  }
  assert.deepEqual([...kinds].sort(), ['add-slot', 'drop', 'keep', 'page', 'remove-slot', 'reset']);
});

test('legacy separates upgrades, forge ranks and attachments and escapes model and quote text', () => {
  const extra = [{ id: 'plain', cardId: 'grit' }, { id: '"><script>', cardId: 'grit', forgeRank: 2, variant: '<b>' }];
  const data = legacyScreen({ extra, page: 1, rivets: { plain: 'ready' }, chosenIds: ['card-11'],
    replacements: ['strike'], quote: () => ({ allowed: false, reasonKey: '<img onerror="bad">' }) });
  assert.match(data.html, /data-rivet="ready"/);
  assert.match(data.html, /Forge rank 2/);
  assert.match(data.html, /&lt;script&gt;/);
  assert.match(data.html, /&lt;img onerror=&quot;bad&quot;&gt;/);
  assert.doesNotMatch(data.html, /<script>|<b>|<img onerror/);
  assert.equal(data.actions['legacy-submit'], undefined);
  const invalid = legacyScreen({ chosenIds: ['missing'] });
  assert.equal(invalid.actions['legacy-submit'], undefined);
  assert.match(invalid.html, /Invalid or stale/);
});

test('rev47 confirms only the quoted original IDs and renders both starter types and signed counts', () => {
  const { init, commands } = campaignCase('legacy', { seed: '0' });
  const state = commands.reduce((s, command) => arc.api.stepArc(s, command).state, arc.api.createArc(init));
  const view = arc.api.arcPublic(state);
  const { campaignId, revision, pending, legacy } = view;
  const stamp = { campaignId, revision, from: pending.from, to: pending.to };
  const draft = { stamp, chosenIds: ['card-11', 'card-12'], replacements: ['strike', 'defend'], page: 2 };
  for (const locale of ['zh-CN', 'en']) {
    const en = locale === 'en';
    const model = legacyModel({ legacy: { ...legacy, pending, stamp }, core: arc.api.arcTower(state).base.core,
      draft, quote: pairs => arc.api.quoteArc(state, { type: 'ARC', op: 'legacy', pairs }), locale });
    const { html, actions } = arcPanel({ name: 'legacy', view, locale, flow: { legacy: model } });
    assert.deepEqual(actions['legacy-submit'].intent, { type: 'ARC', op: 'legacy',
      pairs: [{ id: 'card-11', slotId: 'card-1' }, { id: 'card-12', slotId: 'card-6' }] });
    assert.match(html, en ? /Replace Strike ×1.*Replace Defend ×1/s : /替换打击 ×1.*替换防御 ×1/s);
    assert.match(html, en ? /Atk 6→6 · Def 4→3 · Total 10/ : /攻 6→6 · 防 4→3 · 共 10/);
    assert.match(html, en ? /Def -1 · Other 0→1 \(\+1\)/ : /防 -1 · 其他 0→1 \(\+1\)/);
    assert.match(html, en ? /Base setup, excludes extra loans/ : /基础配置，不含额外借出/);
    assert.match(html, en ? /Selection full.*Skipping discards/s : /已选满两张.*跳过将放弃/s);
    assert.doesNotMatch(html, /data-arc-action="legacy-keep/);
  }
});

test('refit offers only pending IDs with unlit C3 faces, including same-name copies', () => {
  const data = panelCase('refit', 'en');
  const face = { name: '<Twin>', cost: 1, rivet: 'ready' };
  const flow = { faces: { 'card-11': face, 'card-12': face } };
  const screen = arcPanel({ name: 'refit', ...data, flow });
  assert.match(screen.html, /First play each fight this floor \+3 Block/);
  assert.equal(screen.html.match(/data-surface="legacy"/g).length, 2);
  assert.match(screen.html, /&lt;Twin&gt;/);
  assert.doesNotMatch(screen.html, /data-rivet|<Twin>/);
  assert.deepEqual(screen.actions['refit-accept'].intent, { type: 'ARC', op: 'refit', id: 'card-11' });
  assert.deepEqual(screen.actions['refit-decline'].intent, { type: 'ARC', op: 'refit', id: null });
  data.local.selectedId = 'stale';
  assert.equal(arcPanel({ name: 'refit', ...data, flow }).actions['refit-accept'], undefined);
});

const played = { id: 'card-5', cardId: 'strike', upgraded: false, kindOnly: true };
const letter = { act: 3, personId: 'lim', cardId: 'strike', changeId: 'bell-answer', outcome: 'deliver' };
const memory = { letter, played, choice: letter.outcome, changeId: letter.changeId };

test('all six letters reuse the verified bulletin and review through the lazy link has no actions', () => {
  for (const [act, personId, name, duel, delivery] of [
    [1, 'bardin', '巴林', 'kiln-order', 'kiln-supply'],
    [2, 'ilen', '伊伦', 'tide-gate', 'tide-ferry'],
    [3, 'lim', '林姆', 'bell-watch', 'bell-answer'],
  ]) for (const locale of ['zh-CN', 'en']) for (const changeId of [duel, delivery]) {
    const en = locale === 'en';
    const choice = changeId === duel ? 'duel-win' : 'deliver';
    const record = { letter: { ...letter, act, personId, changeId, outcome: choice }, changeId, choice, played };
    const options = { locale, review: true, print: instance => {
      assert.equal(instance, played);
      return { name: '<Strike>', micro: '6 & hit', cost: 1 };
    } };
    const html = arc.keepsakeMarkup(record, options);
    assert.equal(html, keepsakeMarkup(record, options));
    assert.ok(html.includes('— ' + (en ? personId[0].toUpperCase() + personId.slice(1) : name)));
    assert.ok(html.includes(arc.api.storyCopy(changeId, locale).split(en ? '. ' : '。')[2]));
    if (choice === 'deliver') assert.match(html, en ? /You delivered the supplies/ : /你把物资送到了终点/);
    else assert.match(html, en ? /You chose the duel and won/ : /你选择决斗/);
    assert.match(html, en ? /You played.*Card type/s : /你打出过.*牌种/s);
    assert.match(html, /&lt;Strike&gt;.*6 &amp; hit/s);
    assert.equal(html.match(/data-surface="keepsake"/g).length, 1);
    assert.doesNotMatch(html, /data-rivet|<Strike>|<button|<a |letter-close|data-arc-action|most used|最常用|card-5/);
  }
});

test('pending letter checks evidence against the projection and preserves one close action even on fallback', () => {
  const view = { letter, pending: { kind: 'letter', act: 3 } };
  const render = flow => arcPanel({ name: 'letter', view, locale: 'zh-CN', flow });
  const screen = render({ memory, faces: { 'card-5': { name: '打击', micro: '6 伤' } } });
  assert.match(screen.html, /第三幕来信.*你把物资送到了终点.*打击.*6 伤.*铜名牌.*林姆/s);
  assert.match(screen.html, /<footer[^>]*>.*data-arc-action="letter-close".*回到 F20/s);
  assert.deepEqual(screen.actions, { 'letter-close': { kind: 'local', id: 'camp' } });
  for (const flow of [null, { memory: { ...memory, letter: { ...letter, act: 2 } } }]) {
    const fallback = render(flow);
    assert.deepEqual(fallback.actions, screen.actions);
    assert.match(fallback.html, /一路平安，愿在 20 层再见。/);
    assert.doesNotMatch(fallback.html, /card-face|署名|林姆|你打出过/);
  }
});

test('missing testimony omits individual claims and inconsistent endings use the plain farewell', () => {
  for (const record of [null, {}, { ...memory, changeId: 'kiln-order' }, { ...memory, choice: 'duel-win' },
    { ...memory, letter: { ...letter, personId: 'bardin' } }]) {
    const html = keepsakeMarkup(record, { locale: 'en' });
    assert.match(html, /Safe travels\. See you at F20\./);
    assert.doesNotMatch(html, /card-face|arc-letter-sign|You played|supplies/);
  }
  const anonymous = keepsakeMarkup({ ...memory, choice: null, letter: { ...letter, personId: 'unknown-slug' } });
  assert.doesNotMatch(anonymous, /arc-letter-sign|unknown-slug|林姆|你把物资送到了终点/);
  assert.match(anonymous, /你打出过.*打击/s);
  for (const actual of [null, played, { ...played, cardId: 'breaching-blow', kindOnly: false }]) {
    const html = keepsakeMarkup({ ...memory, letter: { ...letter, cardId: 'breaching-blow' }, played: actual });
    if (actual?.cardId === 'breaching-blow') assert.match(html, /你打出过/);
    else assert.doesNotMatch(html, /card-face|你打出过/);
    assert.doesNotMatch(html.replace(/<[^>]+>/g, ''), /牌种|最常用|breaching-blow/);
  }
});

test('one original needs a matching replacement and a live legacy prompt before submit', () => {
  const chosenIds = ['card-12'];
  const unbalanced = legacyScreen({ chosenIds, locale: 'zh-CN', quote: assert.fail });
  assert.match(unbalanced.html, /还需替换 1 张/);
  assert.equal(unbalanced.actions['legacy-submit'], undefined);
  const ready = legacyScreen({ chosenIds, replacements: ['defend'], quote: () => ({ allowed: true }) });
  assert.deepEqual(ready.actions['legacy-submit'].intent.pairs, [{ id: 'card-12', slotId: 'card-2' }]);
  const stale = arcPanel({ name: 'legacy', view: { pending: null }, flow: { legacy: ready.model } });
  assert.deepEqual(stale.actions, {});
  assert.doesNotMatch(stale.html, /data-arc-action/);
});
