import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  DEPLOY_CUE, DEPLOY_GAME, DEPLOY_PICKS, detectDeploymentTrigger,
  projectDeploymentChoice, renderDeploymentBadge, renderDeploymentChoice, renderDeploymentTrigger,
} from '../../src/ui/deployment-view.js';

// Designer pack E5/B/deploy.json: both picks arm at revision 111 and fire once
// on kiln:2:7:0; the second fight kiln:2:9:0 keeps a zero opening.
const KEY = 'f21-2/kiln:2:6:0/dwarven-vein-dig/2';
const DIG = 'kiln:2:6:0';
const FIGHT = 'kiln:2:7:0';
const deployed = (nodeId, key = KEY) => ({ source: 'story', kind: 'deployed', data: { key, nodeId } });
const blockFight = { kind: 'fight', origin: { nodeId: FIGHT, opening: { block: 6, energy: 0, refitId: null } },
  combat: { turn: 1, player: { block: 6, energy: 3 } } };
const energyFight = { kind: 'fight', origin: { nodeId: FIGHT, opening: { block: 0, energy: 1, refitId: null } },
  combat: { turn: 1, player: { block: 0, energy: 4 } } };
const zeroFight = { kind: 'fight', origin: { nodeId: 'kiln:2:9:0', opening: { block: 0, energy: 0, refitId: null } },
  combat: { turn: 1, player: { block: 0, energy: 3 } } };
const audit = { r: 6, done: true, gameId: DEPLOY_GAME, outcome: 'gold-vein', sourceNodeId: DIG };
const choiceInput = (overrides = {}) => ({
  host: 'story', locale: 'zh-CN', pending: { kind: 'deploy', key: KEY },
  deployment: null, spent: [], audit, leg: { depthId: 'tower:22', routeId: 'kiln:year10' },
  notice: 'deploy', ...overrides,
});
const triggerInput = (overrides = {}) => ({
  deployment: { key: KEY, pick: 'block' }, receipts: [deployed(FIGHT)], fight: blockFight,
  locale: 'zh-CN', ...overrides,
});

test('fixed fixture choice keeps the exact 6/3 and 0/4 values', () => {
  assert.equal(DEPLOY_GAME, 'dwarven-vein-dig/2');
  assert.equal(DEPLOY_CUE, 'dig.deploy');
  assert.deepEqual(DEPLOY_PICKS, ['block', 'energy']);
  const choice = projectDeploymentChoice(choiceInput());
  assert.equal(choice.kind, 'deploy');
  assert.equal(choice.key, KEY);
  assert.equal(choice.nodeId, DIG);
  assert.deepEqual(choice.options.map(o => o.pick), ['block', 'energy']);
  assert.deepEqual(choice.options.map(o => o.stats), [{ block: 6, energy: 3 }, { block: 0, energy: 4 }]);
  assert.deepEqual(choice.options.map(o => o.bonus), [{ block: 6, energy: 0 }, { block: 0, energy: 1 }]);
  assert.deepEqual(choice.options.map(o => o.title), ['支架', '先手']);
  assert.match(choice.options[0].statsLabel, /格挡 6 · 能量 3/);
  assert.match(choice.options[1].statsLabel, /格挡 0 · 能量 4/);
  assert.match(choice.lead, /选择下一场战斗的开场加成/);
  for (const value of [choice, choice.options[0], choice.options[1], choice.options[0].action]) {
    assert.ok(Object.isFrozen(value));
  }
  assert.ok(projectDeploymentChoice(choiceInput({ audit: { r: 6, done: true,
    receipt: ['minigame', { gameId: DEPLOY_GAME, outcome: 'minor-ore' }] } })));
});

test('English copy and caller-supplied openings pass through untouched', () => {
  const en = projectDeploymentChoice(choiceInput({ locale: 'en' }));
  assert.deepEqual(en.options.map(o => o.title), ['Brace', 'Initiative']);
  assert.match(en.options[0].statsLabel, /Block 6 · Energy 3/);
  assert.match(en.options[1].statsLabel, /Block 0 · Energy 4/);
  assert.match(en.lead, /Pick one opening bonus/);
  const openings = { block: { block: 9, energy: 2 }, energy: { block: 1, energy: 5 } };
  const snapshot = structuredClone(openings);
  const choice = projectDeploymentChoice(choiceInput({ locale: 'en', openings }));
  assert.deepEqual(choice.options.map(o => o.stats), [{ block: 9, energy: 2 }, { block: 1, energy: 5 }]);
  assert.deepEqual(openings, snapshot);
  assert.throws(() => projectDeploymentChoice(choiceInput({
    openings: { block: { block: -1, energy: 3 } } })), TypeError);
});

test('the submitted action carries only type, op and pick', () => {
  const choice = projectDeploymentChoice(choiceInput());
  for (const pick of DEPLOY_PICKS) {
    const action = choice.options.find(o => o.pick === pick).action;
    assert.deepEqual(Object.keys(action).sort(), ['op', 'pick', 'type']);
    assert.deepEqual(action, { type: 'ARC', op: 'deploy', pick });
    assert.equal(JSON.stringify(action), `{"type":"ARC","op":"deploy","pick":"${pick}"}`);
    assert.equal(action.key, undefined);
    assert.equal('nodeId' in action, false);
    assert.equal('block' in action, false);
    assert.equal('energy' in action, false);
  }
});

test('Tavern, Sandbox, v1, non-mining, failures, spent and armed states stay closed', () => {
  const denied = [
    ['tavern host', { host: 'tavern' }], ['sandbox host', { host: 'sandbox' }],
    ['already armed', { deployment: { key: KEY, pick: 'block' } }],
    ['already spent', { spent: [KEY] }],
    ['legacy v1', { pending: { kind: 'deploy', key: 'f21-2/kiln:2:6:0/dwarven-vein-dig/1' } }],
    ['non-mining table', { pending: { kind: 'deploy', key: 'f21-2/kiln:2:6:0/forge-overheat/1' } }],
    ['no pending', { pending: null }], ['not a deploy', { pending: { kind: 'refit' } }],
    ['cave-in', { audit: { ...audit, outcome: 'cave-in' } }],
    ['cashout', { audit: { ...audit, outcome: 'cashout' } }],
    ['deep cashout', { audit: { ...audit, outcome: 'deep-cashout' } }],
    ['forfeit', { audit: { ...audit, outcome: 'forfeit' } }],
    ['wrong source node', { audit: { ...audit, sourceNodeId: 'kiln:2:9:0' } }],
    ['wrong row', { audit: { ...audit, r: 5 } }],
    ['unfinished row', { audit: { ...audit, done: false } }],
    ['wrong floor', { leg: { depthId: 'tower:21', routeId: 'kiln:year0' } }],
    ['peaceful leg', { leg: { depthId: 'tower:22', routeId: 'kiln:year10', peaceful: true } }],
    ['transit leg', { leg: { depthId: 'tower:22', routeId: 'kiln:rebel1', transit: true } }],
    ['committed notice', { notice: 'deploy-block' }],
  ];
  for (const [label, overrides] of denied) {
    assert.equal(projectDeploymentChoice(choiceInput(overrides)), null, label);
  }
});

test('choice HTML is localized and never marked as triggered', () => {
  const html = renderDeploymentChoice(projectDeploymentChoice(choiceInput()));
  assert.match(html, /^<section class="deployment-choice"/);
  assert.match(html, /data-deployment-choice="true"/);
  assert.match(html, /data-deployment-key="f21-2\/kiln:2:6:0\/dwarven-vein-dig\/2"/);
  assert.match(html, /data-deployment-pick="block"/);
  assert.match(html, /data-deployment-block="6" data-deployment-energy="3"/);
  assert.match(html, /data-deployment-pick="energy"/);
  assert.match(html, /data-deployment-block="0" data-deployment-energy="4"/);
  assert.match(html, /支架/); assert.match(html, /先手/);
  assert.doesNotMatch(html, /deployment-triggered|deployment-trigger|deployment-badge/);
  assert.equal(renderDeploymentChoice(null), '');
  assert.equal(renderDeploymentChoice(choiceInput({ host: 'tavern' })), '');
  assert.match(renderDeploymentChoice(choiceInput({ locale: 'en' })), /Brace/);
});

test('armed badge shows the persisted pick without playing the trigger', () => {
  const zh = renderDeploymentBadge({ deployment: { key: KEY, pick: 'block' }, locale: 'zh-CN' });
  assert.match(zh, /class="deployment-badge"/);
  assert.match(zh, /data-deployment-state="armed"/);
  assert.match(zh, /data-deployment-pick="block"/);
  assert.match(zh, /已部署/); assert.match(zh, /支架/);
  assert.match(zh, /下一场战斗开场生效/);
  assert.doesNotMatch(zh, /data-deployment-triggered|deployment-trigger/);
  assert.match(renderDeploymentBadge({ deployment: { key: KEY, pick: 'energy' }, locale: 'en' }),
    /Armed[\s\S]*Initiative/);
  const receipt = { source: 'story', kind: 'deploy', data: { key: KEY, pick: 'energy' } };
  assert.match(renderDeploymentBadge({ receipt, locale: 'en' }), /Initiative/);
  assert.match(renderDeploymentBadge({ receipts: [receipt], locale: 'zh-CN' }), /先手/);
  assert.match(renderDeploymentBadge({ meta: { deployment: { key: KEY, pick: 'block' } }, locale: 'en' }),
    /Brace/);
  assert.equal(renderDeploymentBadge({ deployment: null, receipt, locale: 'en' }), '');
  assert.equal(renderDeploymentBadge({ meta: { deployment: null }, receipt, locale: 'en' }), '');
  assert.equal(renderDeploymentBadge({ deployment: { key: KEY, pick: 'block' }, triggered: true }), '');
  assert.equal(renderDeploymentBadge({ deployment: { key: KEY, pick: 'gold' }, locale: 'en' }), '');
  assert.equal(renderDeploymentBadge({ locale: 'en' }), '');
});

test('block trigger matches the fixture receipt and marks dig.deploy once', () => {
  const trigger = detectDeploymentTrigger(triggerInput());
  assert.equal(trigger.kind, 'deployment-trigger');
  assert.equal(trigger.triggered, true);
  assert.equal(trigger.pick, 'block');
  assert.equal(trigger.nodeId, FIGHT);
  assert.deepEqual(trigger.opening, { block: 6, energy: 0 });
  assert.deepEqual(trigger.stats, { block: 6, energy: 3 });
  assert.deepEqual(trigger.cue, { id: 'dig.deploy', delayMs: 0, once: true });
  assert.deepEqual(trigger.cues, [trigger.cue]);
  assert.match(trigger.line, /支架 · 格挡 6 · 能量 3/);
  assert.ok(Object.isFrozen(trigger) && Object.isFrozen(trigger.cue));
  const html = renderDeploymentTrigger(trigger);
  assert.match(html, /^<section class="deployment-trigger"/);
  assert.match(html, /data-deployment-triggered="true"/);
  assert.match(html, /data-deployment-pick="block"/);
  assert.match(html, /data-deployment-block="6" data-deployment-energy="3"/);
  assert.match(html, /data-deployment-opening-block="6" data-deployment-opening-energy="0"/);
  assert.match(html, /data-deployment-cue="dig.deploy" data-deployment-cue-once="true"/);
  assert.match(html, /部署生效/);
  assert.doesNotMatch(html, /deployment-badge/);
});

test('energy trigger keeps 0/4 and renders the English notice', () => {
  const trigger = detectDeploymentTrigger(triggerInput({ deployment: { key: KEY, pick: 'energy' },
    fight: energyFight, locale: 'en' }));
  assert.deepEqual(trigger.opening, { block: 0, energy: 1 });
  assert.deepEqual(trigger.stats, { block: 0, energy: 4 });
  assert.match(trigger.line, /Initiative · Block 0 · Energy 4/);
  const html = renderDeploymentTrigger(trigger);
  assert.match(html, /data-deployment-block="0" data-deployment-energy="4"/);
  assert.match(html, /Deployment triggered/);
  assert.equal(renderDeploymentTrigger(null), '');
});

test('no notice after recall, reload, turn 2, a second fight or zero opening', () => {
  const zeroReceipt = deployed('kiln:2:9:0');
  const denied = [
    ['pre-pick recall', { deployment: null }],
    ['post-pick recall', { deployment: null, receipts: [] }],
    ['reload with stale receipt', { deployment: null, receipts: [deployed(FIGHT)] }],
    ['rebuilt fight', { replay: true }],
    ['cue already presented', { presented: true }],
    ['already triggered', { triggered: true }],
    ['tavern host', { host: 'tavern' }], ['sandbox host', { host: 'sandbox' }],
    ['wrong key', { receipts: [deployed(FIGHT, 'f21-2/kiln:2:5:0/dwarven-vein-dig/2')] }],
    ['missing receipt', { receipts: [] }],
    ['second fight zero opening', { receipts: [zeroReceipt], fight: zeroFight }],
    ['second fight no receipt', { receipts: [], fight: zeroFight }],
    ['turn 2', { fight: { ...blockFight, combat: { turn: 2, player: { block: 6, energy: 3 } } } }],
    ['node mismatch', { fight: { ...blockFight, origin: { nodeId: 'kiln:2:9:0',
      opening: { block: 6, energy: 0 } } } }],
    ['missing opening', { fight: { kind: 'fight', origin: { nodeId: FIGHT },
      combat: { turn: 1, player: { block: 6, energy: 3 } } } }],
    ['wrong fight kind', { fight: { ...blockFight, kind: 'event' } }],
    ['bad pick', { deployment: { key: KEY, pick: 'gold' } }],
    ['v1 key', { deployment: { key: 'f21-2/kiln:2:6:0/dwarven-vein-dig/1', pick: 'block' } }],
  ];
  for (const [label, overrides] of denied) {
    assert.equal(detectDeploymentTrigger(triggerInput(overrides)), null, label);
  }
});

test('dynamic trigger fields are escaped in HTML', () => {
  const evil = '<img src=x onerror="alert(1)">';
  const trigger = detectDeploymentTrigger(triggerInput({
    receipts: [{ source: 'story', kind: 'deployed', data: { key: KEY, nodeId: evil } }],
    fight: { kind: 'fight', origin: { nodeId: evil, opening: { block: 6, energy: 0 } },
      combat: { turn: 1, player: { block: 6, energy: 3 } } }, locale: 'en',
  }));
  const html = renderDeploymentTrigger(trigger);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
});

test('invalid hosts, locales and malformed inputs fail loudly', () => {
  assert.throws(() => projectDeploymentChoice({ locale: 'fr' }), TypeError);
  assert.throws(() => projectDeploymentChoice({ host: 'kiln' }), TypeError);
  assert.throws(() => projectDeploymentChoice({ spent: 'none' }), TypeError);
  assert.throws(() => detectDeploymentTrigger({ locale: 'fr' }), TypeError);
  assert.throws(() => detectDeploymentTrigger({ receipts: null }), TypeError);
  assert.throws(() => renderDeploymentBadge({ locale: 'fr' }), TypeError);
});

test('deployment.css stays self-contained with touch and reduced-motion rules', () => {
  const css = readFileSync(new URL('../../src/ui/styles/deployment.css', import.meta.url), 'utf8');
  for (const selector of ['.deployment-choice', '.deployment-option', '.deployment-badge', '.deployment-trigger']) {
    assert.ok(css.includes(selector), selector);
  }
  assert.doesNotMatch(css, /@import/i);
  assert.doesNotMatch(css, /url\s*\(/i);
  assert.doesNotMatch(css, /https?:/i);
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /animation:\s*none/);
});
