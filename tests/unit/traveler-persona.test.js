import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { mountTravelerArt, standee, StandeeArt } from '../../src/ui/battle-standees.js';
import { appearanceMarkup } from '../../src/ui/traveler-copy.js';
import { activeTravelerPersona, mountTravelerPersona, TRAVELER_PERSONA_KEY as KEY } from '../../src/ui/traveler-persona.js';

function harness(initial, { denyRead, denyWrite } = {}) {
  const reads = [], writes = [], changes = [];
  let bytes = initial;
  const events = new EventTarget();
  const storage = {
    getItem(key) { reads.push(key); if (denyRead) throw new Error('private'); return bytes; },
    setItem(key, value) { writes.push([key, value]); if (denyWrite) throw new Error('quota'); bytes = value; },
  };
  const preference = mountTravelerPersona(storage, events, () => changes.push([preference.persona, preference.pageOnly]));
  const fire = (type, fields) => events.dispatchEvent(Object.assign(new Event(type), fields));
  return { preference, reads, writes, changes, events, storage, fire, replace(value) { bytes = value; }, get bytes() { return bytes; } };
}

test('one cold read, raw values only; bad, missing or unavailable bytes are never repaired', async () => {
  assert.equal(KEY, 'sgstory.traveler.persona.v1');
  for (const [bytes, denyRead, expected] of [[null, false, 'male'], ['"female"', false, 'male'],
    ['Female', false, 'male'], ['toString', false, 'male'], ['female', true, 'male'], ['male', false, 'male'], ['female', false, 'female']]) {
    const h = harness(bytes, { denyRead });
    assert.equal(h.preference.persona, expected);
    assert.equal(activeTravelerPersona(), expected);
    assert.equal(h.preference.pageOnly, false);
    h.preference.select(expected);
    h.preference.select('"female"');
    assert.deepEqual(h.reads, [KEY]);
    assert.deepEqual(h.writes, []);
    assert.equal(h.bytes, bytes);
  }
  const source = await readFile(new URL('../../src/ui/traveler-persona.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^import\b/m);
});

test('an explicit change updates this page once and a failed write is page-only', () => {
  for (const denyWrite of [false, true]) {
    const h = harness(null, { denyWrite });
    h.preference.select('female');
    h.preference.select('female');
    assert.equal(activeTravelerPersona(), 'female');
    assert.equal(h.bytes, denyWrite ? null : 'female');
    assert.deepEqual(h.writes, [[KEY, 'female']]);
    assert.deepEqual(h.changes, [['female', denyWrite]]);
    h.preference.select('male');
    assert.deepEqual(h.writes, [[KEY, 'female'], [KEY, 'male']]);
  }
});

test('cross-tab and persisted pageshow re-read authoritative storage and never consume clear', () => {
  const h = harness(null);
  h.replace('female');
  h.fire('storage', { key: KEY, newValue: 'male', storageArea: h.storage });
  assert.equal(h.preference.persona, 'female');
  h.replace(null);
  h.fire('storage', { key: 'sgstory.worlds.v1' });
  h.fire('storage', { key: KEY, storageArea: {} });
  h.fire('pageshow', { persisted: false });
  assert.equal(h.reads.length, 2);
  h.fire('storage', { key: KEY, newValue: 'female' });
  assert.equal(h.preference.persona, 'male');
  h.replace('female');
  h.fire('pageshow', { persisted: true });
  assert.equal(h.preference.persona, 'female');
  let clearSeen = false;
  h.events.addEventListener('storage', event => { if (event.key === null) clearSeen = true; });
  h.replace(null);
  h.fire('storage', { key: null, storageArea: h.storage });
  assert.equal(h.preference.persona, 'male');
  assert.ok(clearSeen);
  assert.deepEqual(h.reads, Array(5).fill(KEY));
  assert.deepEqual(h.writes, []);
});

test('shared Appearance controls have localized text and a non-color selected indicator', () => {
  const html = appearanceMarkup({ persona: 'female', pageOnly: true }, 'zh-CN');
  assert.match(html, /<legend>旅人形象<\/legend>/);
  assert.match(html, /type="button" data-control="persona-male"\s+data-persona-choice="male" aria-pressed="false".*男旅人/);
  assert.match(html, /type="button" data-control="persona-female"\s+data-persona-choice="female" aria-pressed="true".*✓.*女旅人/);
  assert.match(html, />仅本页生效<\/p>/);
});

test('four Traveler art keys keep job semantics and share only the respective persona faces', () => {
  const drawings = new Set();
  for (const persona of ['male', 'female']) for (const job of ['warrior', 'rogue']) {
    const markup = standee({}, job, persona);
    assert.match(markup, new RegExp(`data-standee="${job}" data-facing="right" data-persona="${persona}" data-art-key="traveler-${persona}-${job}"`));
    assert.match(markup, /<svg viewBox="0 0 120 150"/);
    assert.match(markup, persona === 'male' ? /#181e2c[\s\S]*#4a5d78[\s\S]*<circle cx="61"/ : /#262033[\s\S]*#ab5b6d[\s\S]*#49a888[\s\S]*<circle cx="47"/);
    assert.doesNotMatch(markup, /<img/);
    drawings.add(markup.match(/<svg[\s\S]*<\/svg>/)[0]);
  }
  assert.equal(drawings.size, 4);
  const enemy = standee({ definition: { id: 'slag-runner' }, hasArt: true, artPath: './assets/art/enemies/slag-runner.webp' });
  assert.match(enemy, /data-standee="slag-runner" data-facing="left" data-feather[\s\S]*<img[^>]*data-mirror/);
  assert.doesNotMatch(enemy, /data-persona|data-art-key/);
  assert.ok(Object.isFrozen(StandeeArt)); assert.deepEqual(Object.keys(StandeeArt).sort(), ['traveler-female-rogue', 'traveler-female-warrior', 'traveler-male-rogue', 'traveler-male-warrior']);
});

function artMount() {
  const key = 'traveler-female-warrior';
  const { promise, resolve, reject } = Promise.withResolvers();
  const image = { dataset: {}, decode: () => promise, remove() { this.parentNode = null; } };
  const node = { dataset: { artKey: key, facing: 'right' }, isConnected: true, appended: 0,
    ownerDocument: { createElement(tag) { assert.equal(tag, 'img'); return image; } },
    append(image) { this.appended++; image.parentNode = this; } };
  return { node, image, resolve, reject, catalog: { [key]: { src: 'female-warrior.webp', facing: 'right' } } };
}

test('Traveler overlay stays hidden until decode and never replaces the SVG on missing, failure or stale completion', async () => {
  for (const outcome of ['success', 'missing', 'failure', 'detached', 'key-changed']) {
    const { node, image, catalog, resolve, reject } = artMount();
    const mounting = mountTravelerArt(node, outcome === 'missing' ? {} : catalog);
    if (outcome === 'missing') {
      await mounting;
      assert.equal(node.appended, 0);
      continue;
    }
    assert.equal(image.hidden, true);
    assert.equal(image.src, 'female-warrior.webp');
    if (outcome === 'key-changed') node.dataset.artKey = 'traveler-male-rogue';
    if (outcome === 'detached') node.isConnected = false;
    if (outcome === 'failure') reject(new Error('decode failed'));
    else resolve();
    await mounting;
    assert.equal(image.hidden, outcome !== 'success');
    assert.equal(image.parentNode, outcome === 'success' ? node : null);
    await mountTravelerArt(node, catalog);
    assert.equal(node.appended, 1);
  }
});
