import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { cardVisual } from '../../src/ui/components/card-visual.js';
import { inspectorMarkup, mountInspector } from '../../src/ui/components/inspector.js';
import { buildViewModel, queryInspector } from '../../src/ui/viewmodel.js';
import { inspectorCombat } from '../fixtures/inspector.js';

const ids = ['run', 'drawPile', 'discardPile', 'items', 'exhaustPile'];
const story = { key: 'camp/1/leg' };
const state = inspectorCombat();
function zones(locale = 'en') {
  const [run, ...piles] = buildViewModel(state, locale).inspectorZones;
  const stacks = run.stacks.filter(stack => stack.category === 'relic');
  stacks.push({ stackKey: 'cargo', type: 'cargo', category: 'cargo', name: 'Crate', typeLabel: 'Cargo', count: 2 });
  return [run, { id: 'items', name: 'Items', stacks, count: state.relics.length + 2 }, ...piles];
}

const pressed = (action, value) => new RegExp(`data-inspector-action="${action}" data-value="${value}" aria-pressed="true"`);
const tabs = html => [...html.matchAll(/data-inspector-action="zone" data-value="(\w+)"([^>]*?)>(.*?)<\/button>/gs)];

// The mounted controller sees fresh scroll containers on every innerHTML
// replacement. Keep the fixture independent of any browser or game host.
function fixture(mode = story, options) {
  const vm = { inspectorZones: zones(), phase: 'combat', locale: 'en', story: mode };
  const listeners = {};
  const focusable = (name, dataset = {}) => ({
    dataset, isConnected: true,
    focus(options) {
      assert.deepEqual(options, { preventScroll: true });
      dialog.focused = name;
      doc.activeElement = this;
    },
  });
  const controls = { deck: focusable('deck', { control: 'deck' }), items: focusable('items', { control: 'items' }) };
  const doc = {
    activeElement: controls.deck,
    querySelector: selector => controls[selector.match(/data-control="(\w+)"/)?.[1]],
  };
  const dialog = {
    ownerDocument: doc, open: false, max: 900, controls, vm,
    addEventListener(type, listener) { listeners[type] = listener; },
    showModal() { this.open = true; },
    close() { this.open = false; listeners.close(); },
    set innerHTML(html) {
      this.html = html;
      if (this.body) this.body.isConnected = false;
      this.body = {
        isConnected: true, scrollTop: 0, scrollHeight: this.max + 100, clientHeight: 100,
        getBoundingClientRect: () => ({ top: 50, bottom: 150 }),
        querySelectorAll: selector => selector === 'img' ? this.images ?? [] : [],
      };
      this.chips = { scrollLeft: 0 };
      this.tiles = [...html.matchAll(/data-inspector-stack="([^"]+)"/g)].map(([, encoded]) => {
        const inspectorStack = encoded.replaceAll('&quot;', '"');
        return focusable(inspectorStack, { inspectorStack });
      });
    },
    querySelector(selector) {
      if (selector === '.inspector-body') return this.body;
      if (selector === '.inspector-chips') return this.chips;
      return focusable(selector);
    },
    querySelectorAll(selector) {
      assert.equal(selector, '[data-inspector-stack]');
      return this.tiles;
    },
    click(inspectorAction, value = '') {
      const control = { dataset: { inspectorAction, value } };
      listeners.click({ target: { closest: selector => selector === '[data-inspector-action]' ? control : null } });
    },
    detail() {
      const tile = this.tiles[0];
      assert.ok(tile);
      listeners.click({ target: { closest: selector => selector === '[data-inspector-stack]' ? tile : null } });
      return tile.dataset.inspectorStack;
    },
    escape() {
      let prevented = false;
      listeners.keydown({ key: 'Escape', preventDefault() { prevented = true; } });
      if (!prevented) this.close();
    },
  };
  dialog.controller = mountInspector(dialog, () => vm, id => { dialog.restored = id; }, options);
  return dialog;
}

test('all five tabs stay visible with localized unavailable piles and no false counts', () => {
  for (const locale of ['en', 'zh']) {
    const d = fixture();
    d.vm.locale = locale;
    d.vm.inspectorZones = zones(locale);
    d.controller.open('deck');
    assert.deepEqual(tabs(d.html).map(match => match[1]), ids);
    assert.ok(tabs(d.html).every(match => !match[2].includes('disabled')));
    d.vm.inspectorZones[2].available = false;
    d.vm.inspectorZones[2].disabledReason = 'Locked <draw> & "wait"';
    d.controller.refreshLocale();
    assert.match(tabs(d.html)[1][2], /disabled/);
    assert.match(tabs(d.html)[1][3], /Locked &lt;draw&gt; &amp; &quot;wait&quot;/);
    delete d.vm.inspectorZones[2].disabledReason;
    d.click('zone', 'drawPile');
    assert.match(d.html, pressed('zone', 'run'));
    for (const missing of [false, true]) {
      if (missing) d.vm.inspectorZones.length = 2;
      d.vm.phase = 'map';
      d.controller.refreshLocale();
      assert.deepEqual(tabs(d.html).map(match => match[1]), ids);
      for (const [, id, attrs, label] of tabs(d.html)) {
        const pile = id.endsWith('Pile');
        assert.equal(attrs.includes('disabled'), pile);
        assert.equal(label.includes(locale === 'zh' ? '仅战斗中' : 'Combat only'), pile);
        if (pile) assert.match(label, /<small style="font-size: 12px">/);
        assert.doesNotMatch(label.replace(/<[^>]+>/g, ''), /\d/);
      }
    }
  }
});

test('items shortcut starts with relics and remembers cargo after visiting all', () => {
  const d = fixture();
  d.controller.open('items');
  assert.match(d.html, pressed('primary', 'relics'));
  assert.doesNotMatch(d.html, /data-card-category="cargo"/);
  d.click('primary', 'all');
  assert.match(d.html, pressed('primary', 'all'));
  assert.match(d.html, /data-card-category="cargo"/);
  assert.match(d.html, /data-card-category="relic"/);
  d.click('primary', 'cargo');
  assert.doesNotMatch(d.html, /data-card-category="relic"/);
  d.click('zone', 'run');
  d.click('zone', 'items');
  assert.match(d.html, pressed('primary', 'cargo'));
  d.escape();
  d.controller.open('items');
  assert.match(d.html, pressed('primary', 'cargo'));
});

test('20 switches preserve independent grids, selected chips, sorting and focus', () => {
  const d = fixture();
  d.controller.open('deck');
  d.click('primary', 'skill');
  d.body.scrollTop = 345;
  d.chips.scrollLeft = 43;
  d.click('sort');
  d.click('sort-by', 'energy');
  d.click('back');
  d.click('filters');
  d.escape();
  assert.equal(d.body.scrollTop, 345);
  const initial = d.html;
  for (let i = 0; i < 20; i++) {
    const id = ['drawPile', 'items', 'run', 'discardPile', 'exhaustPile', 'run'][i % 6];
    d.click('zone', id);
    assert.match(d.html, pressed('zone', id));
    assert.equal(d.focused, `[data-inspector-action="zone"][data-value="${id}"]`);
    if (id === 'run') {
      assert.equal(d.html, initial);
      assert.match(d.html, pressed('primary', 'skill'));
      assert.equal(d.body.scrollTop, 345);
      assert.equal(d.chips.scrollLeft, 43);
    } else {
      const index = ids.indexOf(id);
      if (id === 'items') assert.match(d.html, pressed('primary', 'relics'));
      assert.equal(d.body.scrollTop, i < 6 ? 0 : index * 30);
      assert.equal(d.chips.scrollLeft, i < 6 ? 0 : index * 10);
      d.body.scrollTop = index * 30;
      d.chips.scrollLeft = index * 10;
    }
  }
  d.click('zone', 'run');
  d.click('sort');
  assert.match(d.html, pressed('sort-by', 'energy'));
});

test('closing from a panel preserves its edits and a new campaign drops them on open', () => {
  const options = { story: { key: 'first/1/leg', renderFace: cardVisual } };
  const d = fixture(null, options);
  d.controller.open('deck');
  assert.match(d.html, /data-surface="inspector"/);
  d.body.scrollTop = 108;
  d.click('sort');
  d.click('sort-by', 'copies');
  d.close();
  d.controller.open('deck');
  assert.equal(d.body.scrollTop, 108);
  d.click('sort');
  assert.match(d.html, pressed('sort-by', 'copies'));
  d.close();
  options.story.key = 'second/1/leg';
  d.controller.open('deck');
  assert.equal(d.body.scrollTop, 0);
  d.click('sort');
  assert.match(d.html, pressed('sort-by', 'name'));
});

test('Escape restores card or item focus and then the original or remounted opener', () => {
  for (const id of ['deck', 'items']) {
    const d = fixture();
    d.controller.open(id);
    d.body.scrollTop = 314;
    d.chips.scrollLeft = 80;
    const key = d.detail();
    assert.match(d.html, /data-panel="detail"/);
    d.body.scrollTop = 10;
    d.escape();
    assert.ok(d.open);
    assert.match(d.html, /data-panel="grid"/);
    assert.equal(d.focused, key);
    assert.equal(d.body.scrollTop, 314);
    assert.equal(d.chips.scrollLeft, 80);
    if (id === 'items') {
      d.controls.items.isConnected = false;
      d.controls.items = { focus(options) {
        assert.deepEqual(options, { preventScroll: true });
        d.focused = 'replacement';
      } };
    }
    d.escape();
    assert.equal(d.open, false);
    assert.equal(d.focused, id === 'deck' ? 'deck' : 'replacement');
  }
});

test('locale clamps the current grid and a new key retires every zone and detail', () => {
  const d = fixture();
  d.controller.open('deck');
  d.click('primary', 'attack');
  d.body.scrollTop = 500;
  d.max = 130;
  Object.assign(d.vm, { locale: 'zh', inspectorZones: zones('zh') });
  d.controller.refreshLocale();
  assert.match(d.html, /牌组/);
  assert.match(d.html, pressed('primary', 'attack'));
  assert.equal(d.body.scrollTop, 130);
  d.click('zone', 'items');
  d.click('primary', 'cargo');
  d.chips.scrollLeft = 45;
  d.detail();
  d.vm.story = { key: 'camp/2/leg' };
  d.controller.refreshLocale();
  assert.match(d.html, pressed('primary', 'deck'));
  assert.equal(d.body.scrollTop, 0);
  d.click('zone', 'items');
  assert.match(d.html, pressed('primary', 'relics'));
  assert.equal(d.chips.scrollLeft, 0);
});

test('visible image decode reapplies clamped offsets without overwriting user scrolling', async () => {
  for (const moved of [true, false]) {
    const d = fixture();
    d.controller.open('deck');
    d.body.scrollTop = 412;
    d.detail();
    d.max = 100;
    const pending = Promise.withResolvers();
    d.images = [
      { getBoundingClientRect: () => ({ top: 70, bottom: 120 }), decode: () => pending.promise },
      { getBoundingClientRect: () => ({ top: 500, bottom: 600 }), decode: () => assert.fail('offscreen') },
    ];
    d.escape();
    assert.equal(d.body.scrollTop, 100);
    if (moved) d.body.scrollTop = 72;
    d.body.scrollHeight = 900;
    pending.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(d.body.scrollTop, moved ? 72 : 412);
  }
});

test('injected C3 consumes public stacks and keeps the outer button, count and disabled state', () => {
  const model = queryInspector(zones());
  const stack = model.stacks.find(stack => stack.count > 1);
  const html = inspectorMarkup({ ...model, stacks: [{ ...stack, disabled: true }] }, 'en', 'grid', null, {
    ...story, renderFace(face, options) {
      assert.equal(face.stackKey, stack.stackKey);
      assert.deepEqual(options, { locale: 'en', surface: 'inspector' });
      return cardVisual(face, options);
    },
  });
  assert.match(html, /class="card inspector-tile" data-inspector-stack="[^"]+".*data-stack-key="[^"]+" disabled\s+aria-label="/);
  assert.ok(html.includes(`class="inspector-count">×${stack.count}</span>`));
  assert.match(html, /class="card-face" data-surface="inspector"/);
  assert.doesNotMatch(html, /data-card-id=/);
  assert.equal(html.match(/data-inspector-stack=/g).length, 1);
});

test('legacy grid stays byte-identical and non-Story mounts retain host navigation', () => {
  const model = queryInspector(buildViewModel(state, 'en').inspectorZones);
  const baseline = inspectorMarkup(model, 'en');
  // SHA-256 of this fixture at bb9a479.
  assert.equal(createHash('sha256').update(baseline).digest('hex'), '0ba8356b7c4c69960a12f25317528552ed05732dfd5608ed9417a580901a4155');
  for (const mode of [undefined, null, false]) {
    assert.equal(inspectorMarkup(model, 'en', 'grid', null, mode), baseline);
    const d = fixture(null);
    d.vm.story = mode;
    d.controller.open('items');
    assert.match(d.html, pressed('primary', 'items'));
    d.click('primary', 'cargo');
    d.click('zone', 'run');
    d.click('zone', 'items');
    assert.match(d.html, pressed('primary', 'items'));
    d.escape();
    assert.equal(d.restored, 'items');
  }
});
