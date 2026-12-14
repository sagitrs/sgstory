import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dwarvenSaboteurDuel as mine } from '../../src/engine/dwarven-saboteur-duel.js';
import { DWARVEN_VEIN_DIG, DWARVEN_VEIN_DIG_V2 as gameId, dwarvenVeinDig } from '../../src/engine/dwarven-vein-dig.js';
import { SABOTEUR_DIG_PRINTING } from '../../src/worlds/minigame-printings.js';
import { digDelta } from '../../src/ui/dig-stage.js';
import { clearDigPreview, digMarkup, handleDigControl } from '../../src/ui/dwarven-dig-view.js';
import { saboteurDeal } from '../fixtures/saboteur-policy.js';

const deal = seed => saboteurDeal(seed, 'tavern/' + SABOTEUR_DIG_PRINTING);
// Designer's tavern-dig.json, kept portable outside the designer workspace.
const commands = [
  ['mg-place', 0, 8, 0], ['mg-survey', 2, 11], ['mg-place', 1, 9, 0], ['mg-blast', 0, 10],
  ['mg-survey', 2, 5], ['mg-place', 2, 10, 3], ['mg-place', 0, 16, 0],
];

// Build the interactive controls from the actual markup. The table is the
// delegation boundary, with focus events and abortable listeners like the host.
function mount(view = mine.publicView(deal(0)), overrides = {}) {
  const writes = [], controls = new Map(), listeners = new Map(), labels = new Map();
  const options = { gameId, view, locale: 'en', modal: { open: false }, sceneToken: 1,
    submit: (...action) => writes.push(action), ...overrides };
  const html = digMarkup(view, options.locale, options);
  const get = key => controls.get('dig-' + key);
  const click = key => handleDigControl(get(key), options);
  const fire = (type, key, detail) => {
    const event = { target: get(key), preventDefault() { this.prevented = true; }, ...detail };
    listeners.get(type)?.(event);
    return event;
  };
  const all = key => [...controls.values()].filter(node => node.dataset[key] !== undefined);
  const table = {
    addEventListener(type, listener, { signal }) {
      listeners.set(type, listener);
      signal.addEventListener('abort', () => listeners.delete(type));
    },
    querySelectorAll: selector => all(selector === '[data-slot]' ? 'slot' : 'cell'),
    querySelector(selector) {
      if (selector === '[data-preview]') return all('preview')[0];
      if (selector === '.dig-stage-preview') return this.overlay;
      if (selector.startsWith('[data-dig-')) {
        if (!labels.has(selector)) labels.set(selector, {});
        return labels.get(selector);
      }
      if (selector.startsWith('button')) return get('cell-' + selector.split('"')[1]);
      return controls.get(selector.split('"')[1]);
    },
  };
  for (const [, tag] of html.matchAll(/<button ([^>]+)>/g)) {
    const attrs = new Map([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]));
    const dataset = {};
    for (const key of ['control', 'cell', 'slot']) if (attrs.has('data-' + key)) dataset[key] = attrs.get('data-' + key);
    const node = {
      dataset, hidden: tag.includes(' hidden'), glyph: {},
      setAttribute: (name, value) => attrs.set(name, value),
      getAttribute: name => attrs.get(name),
      hasAttribute: name => attrs.has(name),
      toggleAttribute: (name, on) => on ? attrs.set(name, '') : attrs.delete(name),
      removeAttribute(name) { if (name === 'data-preview') delete dataset.preview; },
      closest: selector => selector === '.dig-scene' ? table : dataset.cell !== undefined ? node : null,
      querySelector: () => node.glyph,
      insertAdjacentHTML(position, markup) {
        table.overlay = { markup, remove() { delete table.overlay; } };
      },
      focus() {
        table.focused = dataset.control;
        fire('focusin', dataset.control.slice(4));
      },
    };
    controls.set(dataset.control, node);
  }
  return { table, html, writes, get, click, fire, options,
    disabled: key => get(key).getAttribute('aria-disabled') === 'true',
    message: () => table.querySelector('[data-dig-message]').textContent };
}

for (const inHand of [true, false]) test('seed 0 seven confirms, rotate ' + (inHand ? 'in hand' : 'on E2'), () => {
  let game = deal(0);
  const accepted = [];
  for (const action of commands) {
    const [verb, slot, cell, rot] = action;
    const view = mine.publicView(game), original = structuredClone(view);
    const { get, click, fire, table, writes, message, disabled } = mount(view);
    click('slot-' + slot);
    if (rot === 3 && inHand) for (let i = 0; i < 3; i++) click('rotate');
    const target = 'cell-' + cell;
    assert.ok(get(target).hasAttribute('data-target'));
    fire('pointerover', target);
    assert.match(table.overlay.markup, /dig-stage-preview/);
    assert.ok(disabled('confirm'));
    fire('pointerout', target);
    assert.equal(table.overlay, undefined);
    get(target).focus();
    click(target);
    if (rot === 3) {
      if (!inHand) {
        click('rotate');
        assert.match(message(), /Right·Down·Left/);
        click('rotate');
      }
      assert.match(message(), /E2 · Up·Down·Left/);
      assert.match(table.overlay.markup, /M32 32V0 M32 32V64 M32 32H0/);
    }
    if (verb !== 'mg-place') assert.match(message(), /No counterattack this turn/);
    assert.equal(disabled('confirm'), false);
    assert.deepEqual(writes, []);
    assert.deepEqual(view, original);
    click('confirm');
    click('confirm');
    assert.deepEqual(writes, [action]);
    accepted.push(...writes);
    game = mine.step(game, writes[0]);
  }
  assert.deepEqual(accepted, commands);
  assert.deepEqual(mine.settle(game).receipt, { outcome: 'gold-vein', gold: 22 });
});

test('a single legal orientation overrides hand rotation and explains the disabled control', () => {
  const { click, disabled, message, writes } = mount();
  click('slot-1');
  click('rotate');
  click('cell-8');
  assert.ok(disabled('rotate'));
  assert.match(message(), /C2 · Right·Left · Only one legal orientation/);
  click('rotate');
  click('confirm');
  assert.deepEqual(writes, [['mg-place', 1, 8, 0]]);
});

test('hover fallback is temporary and a locked move preserves the last legal rotation', () => {
  const { click, fire, message, writes } = mount();
  click('slot-0');
  click('rotate');
  fire('pointerover', 'cell-8');
  assert.match(message(), /C2 · Up·Right·Left/);
  fire('pointerout', 'cell-8');
  click('cell-1');
  assert.match(message(), /B1 · Up·Right·Down/);
  click('cell-13');
  assert.match(message(), /B3 · Up·Right·Down/);
  click('cell-8');
  assert.match(message(), /C2 · Up·Right·Left/);
  click('cancel');
  assert.deepEqual(writes, []);
});

test('illegal cell stays selected and cannot submit the previous legal cell', () => {
  const { click, get, table, disabled, message, writes } = mount();
  click('slot-0');
  click('cell-8');
  click('cell-10');
  assert.match(message(), /E2 · No orientation connects/);
  assert.equal(get('cell-10').dataset.preview, 'illegal');
  assert.equal(get('cell-8').dataset.preview, undefined);
  assert.equal(table.overlay, undefined);
  assert.ok(disabled('rotate') && disabled('confirm'));
  click('confirm');
  click('cancel');
  assert.deepEqual(writes, []);
});

test('arrow focus, minimum legal angle, Enter lock and Escape cancellation', () => {
  const { click, get, fire, table, writes, message, disabled } = mount();
  click('slot-0');
  const key = (cell, key) => assert.ok(fire('keydown', 'cell-' + cell, { key }).prevented);
  get('cell-8').focus();
  key(8, 'ArrowUp');
  key(2, 'ArrowLeft');
  assert.equal(table.focused, 'dig-cell-1');
  assert.match(message(), /B1 · Up·Right·Down/);
  assert.ok(disabled('confirm'));
  key(1, 'Enter');
  assert.equal(disabled('confirm'), false);
  key(1, 'Escape');
  assert.equal(table.focused, 'dig-slot-0');
  assert.equal(table.overlay, undefined);
  click('confirm');
  assert.deepEqual(writes, []);
});

test('tool preview and discard warn separately in both languages', () => {
  for (const locale of ['zh', 'en']) {
    const { html, click, get, writes, message, disabled } = mount(undefined, { locale });
    assert.match(html, locale === 'zh' ? /弃牌可能触发反击/ : /Discard may trigger a counterattack/);
    click('slot-2');
    click('cell-11');
    assert.match(message(), locale === 'zh' ? /本次不会反击/ : /No counterattack this turn/);
    assert.ok(disabled('rotate') && get('cashout').hidden && get('leave').hidden);
    click('cancel');
    assert.ok(!get('cashout').hidden && !get('leave').hidden && get('discard').hidden);
    assert.deepEqual(writes, []);
    click('slot-2');
    click('discard');
    assert.deepEqual(writes, [['mg-discard', 2]]);
  }
});

test('stale and cancelled confirmations clear without writing', () => {
  const mutations = {
    scene: ({ options }) => options.sceneToken++,
    locale: ({ options }) => options.locale = 'zh',
    route: ({ options }) => options.route = 'lobby',
    version: ({ options }) => options.version = 2,
    legacy: ({ options }) => options.gameId = DWARVEN_VEIN_DIG,
    slot: ({ click }) => click('slot-1'),
    card: ({ options }) => options.view.hand[0] = 'straight',
    legal: ({ options }) => options.view.legal = [],
    deselected: ({ get }) => get('slot-0').setAttribute('aria-pressed', 'false'),
    unlocked: ({ get }) => get('cell-8').removeAttribute('data-preview'),
    target: ({ options }) => options.view.targets[0][0] = [],
    drag: ({ fire }) => fire('pointerout', 'cell-8', { buttons: 1 }),
    touch: ({ fire }) => fire('pointercancel', 'cell-8'),
    clear: ({ table }) => clearDigPreview(table),
    detached: ({ table }) => table.isConnected = false,
    abort: ({ controller }) => controller.abort(),
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    const controller = new AbortController();
    const ui = mount(undefined, { signal: controller.signal });
    ui.click('slot-0');
    ui.click('cell-8');
    mutate({ ...ui, controller });
    ui.click('confirm');
    assert.equal(ui.table.overlay, undefined, name);
    assert.deepEqual(ui.writes, [], name);
  }
});

test('accepted deltas render the plug, removed C2 outline and dark D2 with coordinates', () => {
  for (const seed of [0, 5]) {
    let game = mine.step(deal(seed), commands[0]);
    if (!seed) game = mine.step(game, commands[1]);
    const before = mine.publicView(game);
    const view = mine.publicView(mine.step(game, commands[2]));
    const delta = digDelta(before, commands[2], view);
    const html = digMarkup(view, 'en', { gameId, before, delta });
    assert.match(html, /dig-stage-card/);
    if (!seed) assert.match(html, /Rock plug E2/);
    else {
      assert.match(html, /Rockfall C2 .*Lights out C2 · D2/);
      assert.match(html, /data-removed="true"/);
      assert.match(html, /data-cell="9"[^>]*data-connected="false">.*data-dark="true"/s);
    }
  }
});

test('v1 retains twenty cells and immediate placement', () => {
  const game = dwarvenVeinDig.deal({ rng: () => ({ shuffle: cards => cards }) });
  const { html, click, writes } = mount(dwarvenVeinDig.publicView(game), { gameId: DWARVEN_VEIN_DIG });
  assert.equal(html.match(/data-cell="/g).length, 20);
  assert.doesNotMatch(html, /dig-stage-|dig-confirm|dig-cancel/);
  click('slot-0');
  click('cell-6');
  assert.deepEqual(writes, [['mg-place', 0, 6, 0]]);
});
