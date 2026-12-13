import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../../src/engine/arc-run.js';
import { arcEnemy } from '../../src/ui/arc-art.js';
import { presentArc } from '../../src/ui/arc-presenter.js';
import { battleStage, combatInfoMarkup, paintBattleForecast, quickTarget } from '../../src/ui/battle-stage-view.js';
import { stepGesture } from '../../src/ui/interaction.js';
import { riskText } from '../../src/ui/battle-stage-copy.js';
import { storyForecast } from '../../src/ui/story-forecast.js';
import { towerMarkup, towerModel } from '../../src/ui/tower-view.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';

function opening(name, job = 'warrior') {
  const { init, commands } = campaignCase(name, { job });
  return commands.reduce((state, c) => api.stepArc(state, c).state, api.createArc(init));
}
function end(state) {
  return api.stepArc(state, api.quoteArc(state, { type: 'END_TURN' }).command).state;
}
const first = opening('quick');
const selected = selectedId => ({ mode: 'idle', selectedId });
const present = (state, locale = 'en') => presentArc({ api, state, locale });
function render(state, locale, story, tower = api.arcTower(state)) {
  const arcView = api.arcPublic(state);
  const vm = towerModel(tower, locale, { arcView });
  const arcArt = { depth: arcView.depth, enemy: arcEnemy };
  return { vm, html: towerMarkup(tower, vm, { arcArt, story }), info: combatInfoMarkup(vm) };
}

function validate(html) {
  assert.equal(html.match(/class="battle-forecast"/g)?.length, 1);
  let open = false;
  for (const [tag] of html.matchAll(/<\/?button\b/g)) {
    assert.equal(tag === '</button', open);
    open = !open;
  }
  assert.equal(open, false);
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(ids.length, new Set(ids).size);
  for (const [, id] of html.matchAll(/url\(#([^)]+)\)/g)) assert.ok(ids.includes(id), id);
}

test('only Arc opts in, including when Tower and shared stage have the same art', () => {
  const tower = api.arcTower(first), vm = towerModel(tower, 'en');
  assert.equal(vm.storyBattle, undefined);
  const options = { page: 0, arcArt: { depth: 'tower:21', enemy: arcEnemy } };
  for (const html of [towerMarkup(tower, vm, { ...options, story: {} }),
    battleStage(vm, { ...options, hud: '', job: 'warrior' }),
    battleStage(vm, { ...options, hud: '', job: 'warrior', cues: { stress: { penalty: 'Lab' } } })]) {
    validate(html);
    assert.doesNotMatch(html, /data-story-|data-surface|combat-sound|combat-info|confirm-target/);
    assert.ok(html.indexOf('battle-forecast') < html.indexOf('battle-tray'));
  }
  const { html } = present(first);
  validate(html);
  assert.match(html, /class="battle-header" data-story-combat/);
  assert.match(html, /<h1 class="battle-heading" tabindex="-1"[^>]*>F21/);
  assert.match(html, /arc-pause/);
  assert.doesNotMatch(html, /escort-guard|hud-stats|floor-pack-badge/);
  assert.equal(html.match(/data-surface="hand"/g).length, 5);
  assert.match(html, /data-control="combat-sound"[^>]+aria-pressed="true"/);
  assert.match(html, /data-control="combat-info"[^>]+aria-haspopup="dialog"/);
});

test('quickTarget requires current idle Arc selection and one legal single target', () => {
  const card = { id: 'a', playable: true, targetMode: 'single-enemy', legalTargets: ['enemy-2'] };
  const context = { story: true, gesture: selected('a') };
  assert.equal(quickTarget(card), null);
  assert.equal(quickTarget(card, context), 'enemy-2');
  assert.equal(quickTarget({ ...card, ...context, explicitTarget: true }), 'enemy-2');
  for (const change of [{ playable: false }, { legalTargets: [] }, { legalTargets: ['a', 'b'] },
    { targetMode: 'all-enemies' }, { targetMode: 'none' }, { targetMode: 'self' }]) {
    assert.equal(quickTarget({ ...card, ...change }, context), null);
  }
  for (const change of [{ story: false }, { gesture: selected('b') }, { gesture: { ...selected('a'), mode: 'dragging' } }]) {
    assert.equal(quickTarget(card, { ...context, ...change }), null);
  }
});

test('press holds the same confirm button until release changes the selection or dragging clears it', () => {
  const { vm } = present(first);
  const slot = {
    replaceChildren() { this.firstElementChild = null; },
    set innerHTML(html) {
      assert.match(html, /data-control="confirm-target"/);
      this.firstElementChild = { dataset: { confirmCard: html.match(/data-confirm-card="([^"]+)"/)[1],
        confirmTarget: 'enemy-1', confirmToken: vm.storyBattle.token } };
    },
  };
  const dock = { dataset: {}, querySelector: key => key === '[data-story-confirm]' ? slot : { dataset: {} } };
  const bands = {
    querySelector: key => key === '.battle-forecast' ? dock : {},
    querySelectorAll: key => key === '.actor' ? [] : vm.cards.map(c => ({ dataset: { cardId: c.id } })),
  };
  const paint = gesture => {
    const card = vm.cards.find(c => c.id === (gesture.mode === 'dragging' ? gesture.cardId : gesture.selectedId));
    paintBattleForecast(bands, { card, story: { vm, gesture } });
    return slot.firstElementChild;
  };
  const initial = selected('card-11');
  const button = paint(initial);
  assert.equal(button.dataset.confirmCard, 'card-11');
  const point = { pointerId: 1, x: 100, y: 400 };
  const press = stepGesture(initial, { ...point, type: 'down', cardId: 'card-4' }, vm).gesture;
  assert.equal(quickTarget(vm.cards.find(c => c.id === 'card-11'), { story: true, gesture: press }), null);
  assert.equal(paint(press), button);
  assert.equal(paint(stepGesture(press, { ...point, type: 'move', y: 395 }, vm).gesture), button);
  const released = stepGesture(press, { ...point, type: 'up' }, vm).gesture;
  assert.equal(paint(released).dataset.confirmCard, 'card-4');
  const next = stepGesture(released, { ...point, type: 'down', cardId: 'card-11' }, vm).gesture;
  assert.equal(paint(next).dataset.confirmCard, 'card-4');
  assert.equal(paint(stepGesture(next, { ...point, type: 'move', y: 370 }, vm).gesture), null);
});

test('hand seam uses separate revision-bound controls, scoped SVG references and localized hints', () => {
  const story = { gesture: selected('card-11'), soundEnabled: false, hint: true };
  const { html } = render(first, 'zh', story);
  validate(html);
  const seam = html.split('class="battle-forecast"')[1].split('class="card-row"')[0];
  assert.match(seam, /data-control="confirm-target"[^>]+data-confirm-card="card-11" data-confirm-target="enemy-1" data-confirm-token="arc-fixture:0"/);
  assert.match(seam, /data-side="left" style="--offset:0.5"/);
  assert.match(seam, /对阀门看守打出双斩/);
  assert.match(seam, /点头像确认，也可拖至目标/);
  assert.doesNotMatch(seam, /data-card-id|data-target-id|tabindex|data-stage-aim/);
  assert.match(html, /aria-pressed="false" aria-label="声音已关闭"/);
  assert.match(html, /data-mute-slash/);
  const svg = render(opening('f27'), 'en', { ...story, gesture: selected('card-3') }).html;
  validate(svg);
  assert.match(svg, /data-side="right" style="--offset:1"/);
  assert.match(svg, /url\(#confirm-/);
  assert.match(svg, /Play Strike on Stitch Watch/);
  assert.match(render(first, 'en', { echo: '+2 STR on both hits' }).html, /\+2 STR on both hits/);
});

test('only the refitted instance shows a rivet, including after it returns to hand', () => {
  assert.doesNotMatch(render(first, 'en').html, /data-rivet=/);
  const step = (state, intent) => api.stepArc(state, api.quoteArc(state, intent).command).state;
  const ready = end(step(opening('refit'), { type: 'ARC', op: 'refit', id: 'card-11' }));
  const candidate = { cardInstanceId: 'card-11', targetId: 'enemy-1' };
  const forecast = storyForecast({ tower: api.arcTower(ready), candidate });
  assert.equal(riskText(forecast, 80, 'en'), 'Risk varies\nRivet +3 Block');
  const spent = end(end(step(ready, { type: 'PLAY_CARD', ...candidate })));
  for (const [state, rivet] of [[ready, 'ready'], [spent, 'spent']]) {
    const { html } = present(state);
    assert.equal(html.match(/data-rivet=/g).length, 1);
    assert.ok(html.split('data-card-id="card-11"')[1].split('</button>')[0].includes(`data-rivet="${rivet}"`));
  }
});

test('risk uses the selected branch, includes remaining block and explains uncertainty', () => {
  const tower = api.arcTower(opening('quick', 'rogue'));
  const forecast = storyForecast({ tower, candidate: { cardInstanceId: tower.activeLeg.scene.combat.hand[2].id, targetId: 'enemy-1' } });
  assert.equal(riskText(forecast, 70, 'en'), 'HP loss 8 → 0 · 1 Block left');
  assert.equal(riskText(forecast, 70, 'zh'), '入伤 8 → 0，余 1 甲');
  assert.equal(riskText({ now: forecast.now }, 8, 'en'), 'Lethal');
  assert.match(riskText({ now: { kind: 'unknown', reason: 'hidden-effect' } }, 70, 'en'), /Risk varies\nDepends on draw/);
});

const pair = opening('f24'), watch = opening('f27'), vigil = opening('f28'), bell = opening('f29');
for (const locale of ['zh', 'en']) test(locale + ' public intents, stacks, energy, Rite and Doubt across real turns', () => {
  const en = locale === 'en';
  const start = present(first, locale);
  assert.ok(start.html.includes(en ? 'Lose 8 HP now' : '当前会损失 8 HP'));
  assert.ok(start.html.includes(en ? 'Hit you 8' : '攻你 8'));
  const { vm, html, info } = render(pair, locale, { gesture: selected('card-3'), hint: true });
  validate(html);
  assert.doesNotMatch(html, /confirm-target/);
  assert.ok(html.includes(en ? 'Tap an enemy' : '点选一个敌人'));
  assert.deepEqual(vm.enemies.map(e => e.intent.compact), en ? ['Self +3 Block', 'Hit you 5'] : ['自身 +3 甲', '攻你 5']);
  assert.equal(info.match(/data-actor-info/g).length, 3);
  assert.ok(Object.isFrozen(vm.enemies[0].breakdown[0]));
  assert.deepEqual(vm.enemies[0].breakdown[0], { sourceId: 'enemy-1', targetId: 'enemy-1',
    kind: 'block', amount: 3, hits: null, timing: 'intent', condition: null });
  const second = render(end(pair), locale);
  assert.deepEqual(second.vm.enemies.map(e => e.intent.compact), en ? ['Hit you 7', 'Energize 1'] : ['攻你 7', '储能 1']);
  assert.ok(second.info.includes(en ? 'Base 3 + Energized 1 − Overload 0 = 4' : '基础 3 + 储能 1 − 过载 0 = 4'));
  const rite = render(watch, locale);
  assert.ok(rite.html.includes(en ? 'Rite 1 · Poison first. Alive? +1 STR' : '晨仪 1 · 先毒，存活力量 +1'));
  assert.ok(rite.html.includes(en ? 'Next turn' : '下轮起'));
  assert.ok(rite.info.includes(en ? 'Start of turn: resolve Poison first; if alive, +1 STR' : '回合开始先结算毒，仍存活则力量 +1'));
  const raised = render(end(watch), locale);
  assert.ok(raised.html.includes(en ? 'Hit you 9' : '攻你 9'));
  assert.ok(raised.info.includes(en ? 'Current stacks' : '当前层数'));
  assert.match(raised.html, /data-status-count>1/);
  const shield = render(vigil, locale);
  assert.equal(shield.vm.enemies[0].intent.icon, 'block');
  assert.ok(shield.html.includes(en ? 'Self +4 Block' : '自身 +4 甲'));
  assert.ok(render(bell, locale).html.includes(en ? 'Doubt → Discard' : '疑虑 → 弃牌堆'));
  const twice = render(end(bell), locale);
  assert.match(twice.html, /5×2/);
  assert.deepEqual([...twice.html.matchAll(/data-bell-pip="(\d)"/g)].map(m => m[1]), ['0', '1']);
  assert.ok(render(end(end(end(bell))), locale).html.includes(en ?
    'In hand at end of turn: Weak 1 next turn' : '回合末仍在手中，下轮虚弱 1'));
});

test('skipped attacks retain original details without bell markers or a phantom Rite bonus', () => {
  const state = end(watch), tower = structuredClone(api.arcTower(state));
  const { combat, sidecar } = tower.activeLeg.scene;
  sidecar.stunTarget = 'enemy-1';
  assert.match(render(state, 'en', {}, tower).info, /Original intent.*Hit you 9/);
  combat.enemies[0].statuses.poison = combat.enemies[0].hp;
  const { vm, html } = render(state, 'en', {}, tower);
  assert.equal(vm.enemies[0].intent.compact, 'Poison first · KO');
  assert.equal(vm.enemies[0].intent.original.compact, 'Hit you 8');
  assert.doesNotMatch(html, /data-bell-pip/);
});

test('escort price, eligibility and seals follow the public guard choice', () => {
  const state = opening('recall');
  const ready = present(state);
  assert.match(ready.html, /data-arc-action="escort-guard"/);
  assert.match(combatInfoMarkup(ready.vm), /Escort seals 0\/2 · Guard 1 Energy · Ready/);
  const { command } = api.quoteArc(state, { type: 'ARC', op: 'guard' });
  const spent = present(api.stepArc(state, command).state);
  assert.doesNotMatch(spent.html, /data-arc-action="escort-guard"/);
  assert.match(combatInfoMarkup(spent.vm), /Guard unavailable/);
});

test('empty and paginated hands keep both rows around a single seam', () => {
  const tower = api.arcTower(first);
  const vm = towerModel(tower, 'en', { arcView: api.arcPublic(first) });
  const sixth = { ...vm.cards[1], id: 'sixth' };
  for (const cards of [[], [sixth], [...vm.cards, sixth]]) {
    const html = towerMarkup(tower, { ...vm, cards }, { page: 1, story: { gesture: selected('sixth') } });
    validate(html);
    assert.equal(html.match(/class="card-row"/g).length, 2);
    assert.equal(html.includes('data-pages="2"'), cards.length > 5);
    assert.equal(html.includes('data-confirm-card="sixth"'), cards.length > 0);
    if (cards.length) assert.match(html, /data-side="left" style="--offset:0"/);
  }
});
