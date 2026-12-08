import assert from 'node:assert/strict';
import test from 'node:test';
import { COMBAT_PACE_KEY as KEY, COMBAT_PACES, combatPaceMarkup, mountCombatPace,
  normalizeCombatPace, paintCombatPacePreferences } from '../../src/ui/combat-pace.js';

function harness(bytes, { denyRead = false, denyWrite = false } = {}) {
  const changes = [], writes = [];
  const events = new EventTarget();
  const storage = {
    getItem(key) {
      assert.equal(key, KEY);
      if (denyRead) throw new Error('private');
      return bytes;
    },
    setItem(key, value) {
      writes.push([key, value]);
      if (denyWrite) throw new Error('quota');
      bytes = value;
    },
  };
  const pref = mountCombatPace(storage, events, () => changes.push([pref.pace, pref.pageOnly]));
  const fire = (type, fields) => events.dispatchEvent(Object.assign(new Event(type), fields));
  return { pref, changes, writes, fire, storage, replace(value) { bytes = value; }, get bytes() { return bytes; } };
}

test('combat pace accepts raw choices and defaults to Standard without writing at mount', () => {
  assert.equal(KEY, 'sgstory.combat.pace.v1');
  assert.deepEqual(COMBAT_PACES, ['standard', 'fast']);
  assert.ok(Object.isFrozen(COMBAT_PACES));
  for (const bytes of [null, undefined, '"fast"', 'toString', 'FAST', 'fast', 'standard']) {
    const h = harness(bytes);
    const expected = bytes === 'fast' ? 'fast' : 'standard';
    assert.equal(normalizeCombatPace(bytes), expected);
    assert.equal(h.pref.pace, expected);
    assert.equal(h.pref.pageOnly, false);
    h.pref.select(expected);
    h.pref.select('invalid');
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.changes, []);
  }
  assert.equal(harness('fast', { denyRead: true }).pref.pace, 'standard');
});

test('selection saves the preference, or applies it locally on write failure', () => {
  for (const denyWrite of [false, true]) {
    const h = harness(null, { denyWrite });
    h.pref.select('fast');
    h.pref.select('fast');
    assert.equal(h.bytes, denyWrite ? null : 'fast');
    assert.deepEqual(h.writes, [[KEY, 'fast']]);
    assert.deepEqual(h.changes, [['fast', denyWrite]]);
    h.pref.select('standard');
    assert.deepEqual(h.writes, [[KEY, 'fast'], [KEY, 'standard']]);
  }
});

test('storage events and persisted pages re-read the shared preference without writing', () => {
  const h = harness(null);
  h.replace('fast');
  h.fire('storage', { key: 'another-key' });
  h.fire('storage', { key: KEY, storageArea: {} });
  h.fire('pageshow', { persisted: false });
  assert.equal(h.pref.pace, 'standard');
  h.fire('storage', { key: KEY, newValue: 'standard', storageArea: h.storage });
  assert.equal(h.pref.pace, 'fast');
  h.replace(null);
  h.fire('storage', { key: null, storageArea: h.storage });
  assert.equal(h.pref.pace, 'standard');
  h.replace('fast');
  h.fire('pageshow', { persisted: true });
  assert.equal(h.pref.pace, 'fast');
  assert.deepEqual(h.changes, [['fast', false], ['standard', false], ['fast', false]]);
  assert.deepEqual(h.writes, []);
});

test('combat pace markup and in-place painting expose both localized choices, description and fallback', () => {
  for (const [locale, legend, standard, fast, description, fallback] of [
    ['en', 'Combat Animations', 'Standard', 'Fast', 'Compressed hit timings with no stagger for rapid play.', 'This page only'],
    ['zh-CN', '战斗动画', '标准', '快速', '效率优先：压缩动作时长与等待间隔，快速连出更跟手。', '仅本页生效'],
  ]) {
    const markup = combatPaceMarkup({ pace: 'standard', pageOnly: false }, locale);
    assert.ok(markup.includes(`<legend>${legend}</legend>`));
    assert.match(markup, new RegExp(`data-control="pace-standard"\\s+data-pace-choice="standard" aria-pressed="true".*✓.*${standard}`));
    assert.match(markup, new RegExp(`data-control="pace-fast"\\s+data-pace-choice="fast" aria-pressed="false".*✓.*${fast}`));
    assert.match(markup, /data-pace-status role="status" hidden/);
    assert.ok(combatPaceMarkup({ pace: 'fast', pageOnly: true }, locale).includes(`>${fallback}</p>`));
    const toggles = COMBAT_PACES.map(id => ({ dataset: { paceChoice: id }, setAttribute(key, value) { this[key] = value; } }));
    const detail = {}, status = {};
    const nodes = { '[data-pace-choice]': toggles, '[data-pace-description]': [detail], '[data-pace-status]': [status] };
    const root = { querySelectorAll(selector) { return nodes[selector]; } };
    paintCombatPacePreferences(root, { pace: 'fast', pageOnly: true }, locale);
    assert.deepEqual(toggles.map(node => node['aria-pressed']), ['false', 'true']);
    assert.equal(detail.textContent, description);
    assert.deepEqual(status, { hidden: false, textContent: fallback });
    paintCombatPacePreferences(root, { pace: 'standard', pageOnly: false }, locale);
    assert.deepEqual(toggles.map(node => node['aria-pressed']), ['true', 'false']);
    assert.notEqual(detail.textContent, description);
    assert.deepEqual(status, { hidden: true, textContent: '' });
  }
});
