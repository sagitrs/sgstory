import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { arcStage as renderStage } from '../../src/ui/arc-stage.js';
export { arcStageText } from '../../src/ui/arc-stage.js';
import { currentTowerEvent, previewTowerPlay, resolveTowerVerb } from '../../src/engine/tower-run.js';
import { travelerTowerView } from '../../src/engine/traveler-run.js';
import { FORGE_OVERHEAT } from '../../src/engine/forge-overheat.js';
import { presentArc, readArcAction } from '../../src/ui/arc-presenter.js';
import { formatRelicRules } from '../../src/ui/relic-format.js';
import { towerMarkup, towerModel, towerPicker } from '../../src/ui/tower-view.js';
import { panelCase } from '../fixtures/arc-panels.mjs';
import { fixtureCopy, stageCase, STAGE_CASES } from '../fixtures/arc-stage.mjs';
import * as api from '../../src/engine/arc-run.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';
import { checkpoints } from '../fixtures/arc-presenter.mjs';
import { crownDoor, gameAction } from '../fixtures/forge-overheat.js';
import * as tower from '../fixtures/tower-policy.js';
import * as traveler from '../fixtures/traveler-policy.js';

const cases = checkpoints();
const base = tower.embark(tower.start());
function render({ view, local, locale, tower = base }, extras) {
  const api = { arcTower: s => s, arcPublic: () => view, storyCopy: fixtureCopy };
  return presentArc({ state: view ? tower : null, api, locale, local, ...extras });
}
function check(screen, view, read = readArcAction) {
  const keys = [...screen.html.matchAll(/data-arc-action="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(keys).size, keys.length);
  for (const [key, action] of Object.entries(screen.actions)) {
    assert.ok(keys.includes(key), key);
    assert.deepEqual(read(screen, key), action);
    if (action.kind === 'choice') {
      const choice = view.choices.find(c => c.key === action.key);
      assert.ok(choice.enabled && (choice.intent || choice.picker));
    }
  }
}

test('empty start keeps both jobs available while editing advanced inputs', () => {
  const empty = panelCase('empty');
  for (const advanced of [false, true]) {
    const screen = presentArc({ state: null, local: { ...empty.local, advanced } });
    check(screen);
    assert.equal(screen.vm, null);
    for (const job of ['warrior', 'rogue']) assert.deepEqual(readArcAction(screen, 'job-' + job), { kind: 'start', job });
    assert.equal(!!readArcAction(screen, 'seed'), advanced);
  }
});

test('a repaint retires the entire immutable action map, including identical keys', () => {
  const screen = render(panelCase('empty'));
  for (const key of ['constructor', 'toString', '__proto__', 'job-mage', ['job-warrior'], null]) {
    assert.equal(readArcAction(screen, key), null);
  }
  for (const fake of [null, { ...screen }, Object.create(screen)]) assert.equal(readArcAction(fake, 'job-warrior'), null);
  assert.throws(() => { screen.actions['job-warrior'].job = 'rogue'; });
  render(panelCase('empty'));
  assert.equal(readArcAction(screen, 'job-warrior'), null);
});

test('D panels own one overlay and submit only the pending operation', () => {
  for (const name of ['legacy', 'legacy-two', 'refit', 'letter', 'recall-fight', 'recall-minigame']) {
    const data = panelCase(name);
    const recall = name.startsWith('recall');
    if (recall) data.local.dialog = 'recall';
    const screen = render(data);
    check(screen, data.view);
    assert.equal(screen.html.match(/data-arc="(legacy|refit|letter|recall)"/g).length, 1);
    const submits = Object.values(screen.actions).filter(a => a.kind === 'submit');
    if (recall) assert.deepEqual(readArcAction(screen, 'confirm-recall'), { kind: 'local', id: 'recall' });
    else if (name === 'letter') assert.deepEqual(readArcAction(screen, 'letter-close'), { kind: 'local', id: 'camp' });
    else {
      assert.ok(submits.length);
      for (const { intent } of submits) assert.equal(intent.op, data.view.pending.kind);
    }
    const paused = render(data, { local: { dialog: 'pause' } });
    assert.equal(paused.html.match(/data-arc="pause"/g).length, 1);
    assert.equal(readArcAction(paused, 'pause').id, 'resume');
    assert.equal(paused.vm.phase, 'panel');
  }
});

test('I choices route by projected key with prices, real relic rules and no legacy controls', () => {
  for (const locale of ['en', 'zh']) for (const name of STAGE_CASES) {
    const data = stageCase(name, locale);
    if (name === 'escort') data.tower = cases['fight-guard'].tower;
    const screen = render(data);
    check(screen, data.view);
    assert.doesNotMatch(screen.html, /continue-outcome|worlds-hand|climb-route|hamlet-recall/);
    if (name === 'endpoint') {
      assert.equal(readArcAction(screen, 'endpoint-deliver'), null);
      assert.equal(readArcAction(screen, 'endpoint-duel').key, data.view.choices[0].key);
    } else if (name === 'relic') {
      const item = screen.vm.item('lodged-rivet');
      assert.ok(screen.html.includes(formatRelicRules(item, locale)));
    } else {
      const expanded = render(data, { local: { expanded: true } });
      const keys = Object.values(expanded.actions).filter(a => a.kind === 'choice').map(a => a.key);
      assert.deepEqual(keys.sort(), data.view.choices.filter(c => c.enabled).map(c => c.key).sort());
    }
  }
});

test('contract and reward choices survive scene adaptation, with dismissible notices', () => {
  for (const scene of ['map', 'reward', 'clear']) {
    const data = stageCase('shop');
    data.view.scene = scene;
    data.view.row = scene === 'map' ? 3 : 11;
    data.view.notice = 'gainRivet';
    if (scene === 'map') data.view.pending = { kind: 'contract', row: 3 };
    const screen = render(data);
    assert.match(screen.html, /data-arc-notice/);
    assert.ok(readArcAction(screen, 'choice-1'));
    assert.doesNotMatch(render(data, { local: { dismissed: true } }).html, /data-arc-notice/);
  }
});

test('blank public copy keys still identify each draft, purchase and contract decision', () => {
  const data = stageCase('shop', 'en');
  const option = (key, args, intent) => ({ ...data.view.choices[0], key, args, intent, titleKey: '', bodyKey: '' });
  data.view.choices = [option('buy/good/-', { kind: 'good', id: 'sealed-forge-core' },
    { type: 'VERB', verbId: 'buy', entityId: 'good' })];
  assert.match(render(data).html, /Sealed Forge Core/);
  data.view.scene = 'reward';
  data.view.choices = ['grit', null].map(id => option('draft/-/' + (id ?? '-'), { cardId: id },
    { type: 'VERB', verbId: 'draft', entityId: null, selection: id }));
  const draft = render(data);
  assert.match(draft.html, /Grit/);
  assert.match(draft.html, /Skip/);
  data.view.pending = { kind: 'contract', row: 3 };
  data.view.choices = [true, false].map(accept => option('contract/-/' + accept, {}, { type: 'ARC', op: 'contract', accept }));
  const contract = render(data);
  assert.match(contract.html, /Accept the escort/);
  assert.match(contract.html, /Decline the escort/);
  assert.equal(readArcAction(contract, 'choice-2').key, 'contract/-/false');
});

test('native combat preserves legal targets, persona, pause focus key and cold replay', () => {
  for (const [name, data] of Object.entries(cases)) {
    if (data.tower.activeLeg?.scene.kind !== 'fight') continue;
    const screen = render(data, { persona: 'female' });
    check(screen, data.view);
    assert.match(screen.html, /data-persona="female"/);
    assert.match(screen.html, /data-arc-focus-key="pause"/);
    if (/^f2/.test(name)) assert.match(screen.html, /data-arc-foe=/);
    if (/^f2[78]/.test(name)) {
      assert.match(screen.html, /data-arc-backdrop=/);
      assert.doesNotMatch(screen.html, /f21-kiln/);
      const map = { ...stageCase('doors'), tower: base };
      map.view.depth = data.view.depth;
      assert.doesNotMatch(render(map).html, /f21-kiln/);
    }
    for (const card of screen.vm.cards.filter(c => c.playable)) for (const target of card.legalTargets) {
      assert.ok(previewTowerPlay(data.tower, card.id, card.targetMode === 'single-enemy' ? target : null).playable);
    }
    const paused = render(data, { local: { dialog: 'pause' } });
    assert.doesNotMatch(paused.html, /battle-header/);
    assert.equal(render(structuredClone(data), { persona: 'female' }).html, screen.html);
  }
});

test('native picker keeps the original actor and viable second selection until price confirmation', () => {
  const s = tower.until(tower.embark(tower.start(2)), s => currentTowerEvent(s)?.choices.some(c => c.id === 'refit'));
  const pick = selection => towerPicker(s, 'en', 'refit', 'bardin', selection);
  const first = pick().options[0], second = pick(first.selection).options[0];
  assert.ok(!resolveTowerVerb(s, 'refit', 'bardin', first.selection).allowed);
  assert.ok(resolveTowerVerb(s, 'refit', 'bardin', second.selection).allowed);
  const data = stageCase('bardin');
  data.tower = s;
  data.view.choices = [{ ...data.view.choices[0], intent: null, confirm: true, cost: { gold: 60, hp: 0, energy: 0 },
    picker: { kind: 'native', verbId: 'refit', entityId: 'bardin', ids: pick().options.map(o => o.id) } }];
  const screen = render(data);
  assert.match(screen.html, /data-arc-cost-gold="60"/);
  assert.match(screen.html, /data-arc-confirm="true"/);
  assert.deepEqual(readArcAction(screen, 'choice-1'), { kind: 'choice', key: data.view.choices[0].key });
});

test('native forge remains interactive with pause and a single recall', () => {
  const tower = travelerTowerView(gameAction(crownDoor().door, 'mg-start', FORGE_OVERHEAT));
  const screen = render({ ...panelCase('recall-minigame'), tower });
  assert.match(screen.html, /data-control="mg-coal"/);
  assert.equal(readArcAction(screen, 'journey'), null);
  assert.equal(screen.html.match(/data-control="hamlet-recall"/g).length, 1);
  assert.equal(readArcAction(screen, 'pause').id, 'pause');
});

// Recorded on c065ca0 with the same unmodified v8 traveler policy.
test('no injection preserves the complete legacy HTML byte for byte', () => {
  const start = traveler.embark(traveler.start());
  for (const [scene, hash] of Object.entries({
    junction: 'eb55eacf90eb365022735c3187929b7dbce7a0703ef34fd3fcca8711baac3f2a',
    fight: 'ab4038760641b4aeb89388db3f506d716c64494116a3ebbd365cd5f977a86409',
    reward: '731c7f2cc37f837658be412af108d3b38e4b5cfe5f99e9b2c9455fcadc5b8c06',
    shop: '74475b0d27c150e3c9d227f4840d67b7c0fac540045927228593052d7a73f7bf',
    rest: '6f15555fe53072762ae638442a233acc05df5667c16a4ab2fcd45bc01e1f9e46',
  })) {
    const s = travelerTowerView(traveler.until(start, state => state.activeLeg.scene.kind === scene));
    const html = towerMarkup(s, towerModel(s, 'en'), { page: 0, narrative: '' });
    assert.equal(createHash('sha256').update(html).digest('hex'), hash, scene);
  }
});

test('real Story campaigns resolve instance, spoil and legacy labels in both locales', () => {
  for (const name of ['refit', 'legacy', 'recall', 'clear-draft', 'dig-choice']) {
    const { init, commands } = campaignCase(name);
    const state = commands.reduce((s, command) => api.stepArc(s, command).state, api.createArc(init));
    const local = name === 'recall' ? { dialog: 'recall' } : {};
    for (const locale of ['zh-CN', 'en']) {
      const en = locale === 'en';
      const { html } = presentArc({ state, api, locale, local });
      const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      assert.doesNotMatch(text, /tower:\d+|leg\s*\d+:spoil:|\bcard\s+\d+\b|\b(strike|defend|grit)\b|twin cut/);
      if (name === 'refit') assert.match(text, en ? /Grit\+ Twin Cut\+/ : /斗志\+ 双斩\+/);
      if (name === 'legacy') assert.match(text, en ? /Grit #1 Grit #2 Twin Cut\+.*Strike #1.*Defend #1/ : /斗志 #1 斗志 #2 双斩\+.*打击 #1.*防御 #1/);
      if (name === 'recall') assert.match(text, en ? /Slag Apron.*Grit #1.*Grit #2.*Twin Cut\+/ : /炉裙.*斗志 #1.*斗志 #2.*双斩\+/);
      if (name === 'clear-draft') assert.match(text, en ? /Clear Draft.*Rules: / : /通层选牌.*规则：/);
      if (name === 'dig-choice') assert.match(text, en ? /F22 · Row 7.*Last step: / : /22层 · 第 7 行.*上一步结果：/);
    }
  }
});

test('journey and preview retire the old registry, with separate cancel, review and confirm keys', () => {
  const state = api.createArc(campaignCase('quick').init);
  const show = dialog => presentArc({ api, state, local: { dialog } });
  const run = show(null);
  assert.match(run.html, /data-control="arc-pause"/);
  assert.equal(readArcAction(run, 'journey').id, 'journey');
  assert.equal(readArcAction(run, 'recall'), null);
  const journey = show('journey');
  assert.equal(readArcAction(run, 'journey'), null);
  assert.deepEqual(journey.vm.cards, []);
  assert.equal(readArcAction(journey, 'cancel-journey').id, 'cancel');
  assert.equal(readArcAction(journey, 'recall').id, 'recall');
  assert.equal(readArcAction(journey, 'confirm-recall'), null);
  const preview = show('recall');
  assert.equal(readArcAction(journey, 'recall'), null);
  assert.equal(readArcAction(preview, 'recall'), null);
  assert.equal(readArcAction(preview, 'cancel-recall').id, 'cancel');
  assert.equal(readArcAction(preview, 'confirm-recall').id, 'recall');
  assert.match(preview.html, /<h1[^>]*tabindex="-1"/);
  const pause = show('pause');
  assert.equal(readArcAction(preview, 'confirm-recall'), null);
  assert.equal(readArcAction(pause, 'confirm-recall'), null);
  for (const dialog of [null, 'recall', 'journey']) {
    const screen = render({ tower: api.arcTower(state), view: { ...api.arcPublic(state), recall: null }, local: { dialog } });
    assert.doesNotMatch(screen.html, /data-arc-action="(journey|recall|confirm-recall)"/);
  }
});

let stageCalls = 0;
export function arcStage(options) {
  stageCalls++;
  return renderStage(options);
}

test('real endpoint and shop use one decision frame and a single current registry', async () => {
  const hook = registerHooks({ resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('arc-presenter.js?count') && specifier === './arc-stage.js') {
      return { url: import.meta.url, shortCircuit: true };
    }
    return next(specifier, context);
  } });
  const { presentArc, readArcAction } = await import('../../src/ui/arc-presenter.js?count').finally(() => hook.deregister());
  for (const [name, count, decision] of [['legacy', 50, 'endpoint'], ['legacy', 51, 'endpoint'], ['shop', 22, 'shop']]) {
    const { init, commands } = campaignCase(name);
    const state = commands.slice(0, count).reduce((s, cmd) => api.stepArc(s, cmd).state, api.createArc(init));
    const view = api.arcPublic(state);
    for (const expanded of [false, true]) {
      stageCalls = 0;
      const screen = presentArc({ state, api, locale: 'en', local: { expanded } });
      assert.equal(stageCalls, 1);
      check(screen, view, readArcAction);
      assert.equal(screen.html.match(/data-arc="stage"/g).length, 1);
      assert.match(screen.html, new RegExp(`<nav[^>]+data-arc-decision="${decision}"`));
      assert.doesNotMatch(screen.html, /data-arc-action="dismiss"|data-arc-relic=/);
      if (decision === 'shop') {
        assert.equal(readArcAction(screen, 'shop-leave').key, 'pass/-/-');
      } else {
        assert.equal(screen.html.match(/data-arc-endpoint-action=/g).length, 2);
        assert.equal(Boolean(readArcAction(screen, 'endpoint-talk')), expanded);
        assert.equal(Boolean(readArcAction(screen, 'endpoint-observe')), expanded);
        assert.equal(Boolean(readArcAction(screen, 'endpoint-deliver')), count === 51);
        assert.equal(Boolean(readArcAction(screen, 'endpoint-freight')), count === 50);
        if (count === 50) assert.match(screen.html, /53 → 23G/);
      }
    }
  }
});

test('Story options reach only the combat surface and preserve default risk and revision', () => {
  const state = api.createArc(campaignCase('quick').init);
  const story = { soundEnabled: false, gesture: { mode: 'idle', selectedId: 'card-11' }, hint: true };
  const screen = presentArc({ api, state, locale: 'en', story });
  assert.equal(screen.vm.storyBattle.token, 'arc-fixture:0');
  assert.match(screen.html, /data-story-combat\b/);
  assert.match(screen.html, /combat-sound[^>]*aria-pressed="false"/);
  assert.match(screen.html, /data-confirm-token="arc-fixture:0"/);
  assert.match(screen.html, /Tap portrait or drag to target/);
  assert.match(screen.html, /Lose 8 HP now/);
  const custom = presentArc({ api, state, locale: 'en', story: { ...story, token: 'other:8', echo: 'A & B',
    forecast: { now: { kind: 'exact', hpLoss: 3, min: 3, max: 3 } } } });
  assert.match(custom.html, /data-confirm-token="other:8"/);
  assert.match(custom.html, /A &amp; B/);
  assert.match(custom.html, /Lose 3 HP now/);
  const panel = presentArc({ api, state, story, local: { dialog: 'pause' } });
  assert.doesNotMatch(panel.html, /data-story-combat|confirm-target/);
});
