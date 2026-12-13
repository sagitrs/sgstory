import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { ASSET_IDS, assetUrl } from '../../src/ui/asset-url.js';

const card = './assets/art/cards/twin-cut.webp';
const aliases = [card, card.slice(1), card.slice(2)];
const missing = './assets/art/cards/unregistered.webp';
const hostile = [
  missing, null, undefined, 1, {}, [card], '__proto__', 'constructor', '', ' ', ' ' + card,
  'http://example.org/art.webp', 'https://example.org/art.webp', '//example.org/art.webp',
  'data:image/png;base64,AAAA', 'javascript:alert(1)', 'file:///art.webp',
  '../' + card, './assets/../' + card, './assets/%2e%2e/' + card, './assets/%252e%252e/' + card,
  card.replace('art/', 'art\\'), card.replace('art/', 'art//'), card + '?v=1', card + '#x',
  card + '\n', card + '"', './assets/art/ledger.json',
];

test('source inventory matches the three reviewed ledgers and preserves original URLs', () => {
  const paths = ['ledger.json', 'standees/ledger.json', 'pantheon/ledger.json'].flatMap(file => {
    const { entries } = JSON.parse(readFileSync(new URL('../../assets/art/' + file, import.meta.url)));
    return entries.filter(entry => file !== 'ledger.json' || entry.status === 'accepted')
      .map(entry => './' + entry.path);
  });
  assert.ok(Object.isFrozen(ASSET_IDS));
  assert.deepEqual([...ASSET_IDS].sort(), paths.sort());
  assert.equal(assetUrl('portal.png'), 'portal.png');
  assert.equal(assetUrl('other.png'), null);
  for (const path of [...paths, ...aliases]) assert.equal(assetUrl(path), path);
  for (const path of hostile) assert.equal(assetUrl(path), null);
});

const objectUrl = digit => 'o/' + digit.repeat(64) + '.webp';
const female = './assets/art/standees/traveler-female-rogue.webp';
const enemy = './assets/art/enemies/slag-runner.webp';
const front = './assets/art/pantheon/tarot-hermes.webp';
const back = './assets/art/pantheon/tarot-back.webp';
const map = {
  worlds: {
    [card]: objectUrl('a'), './assets/art/cards/strike.webp': objectUrl('a'),
    [female]: objectUrl('b'), [enemy]: objectUrl('c'),
    [front]: objectUrl('d'), [back]: objectUrl('e'),
    [missing]: objectUrl('f'), 'portal.png': objectUrl('f'),
  },
  classic: { [card]: objectUrl('1') },
  custom: { [card]: 'https://example.org/' + objectUrl('a') },
  kiln: { [card]: 'o/../' + objectUrl('a') },
  tavern: { [card]: objectUrl('a') + '#x' },
};

// Exercise the build loader contract in memory, with no compiler dependency
// or writable runtime switch. All consumers import the same substituted module.
test('build resolves only registered, mode-authorized objects at the UI boundary', async t => {
  const source = new URL('../../src/ui/asset-url.js', import.meta.url).href;
  const built = source + '?built';
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const result = next(specifier, context);
      return result.url === source ? { ...result, url: built } : result;
    },
    load(url, context, next) {
      const result = next(url, context);
      if (url !== built) return result;
      const marker = 'const ASSET_MAP = null;';
      const code = result.source.toString();
      assert.equal(code.split(marker).length, 2);
      return { ...result, source: code.replace(marker, `const ASSET_MAP = ${JSON.stringify(map)};`) };
    },
  });
  globalThis.location = { pathname: '/sgstory/r/build/worlds.html' };
  globalThis.document = { baseURI: 'https://example.org/sgstory/' };
  t.after(() => {
    hooks.deregister();
    delete globalThis.location;
    delete globalThis.document;
  });

  const { assetUrl: resolve } = await import('../../src/ui/asset-url.js');
  for (const path of [...aliases, './assets/art/cards/strike.webp']) assert.equal(resolve(path), objectUrl('a'));
  for (const path of hostile) assert.equal(resolve(path), null);
  assert.equal(resolve('portal.png'), null);
  assert.equal(resolve(card, 'classic'), objectUrl('1'));
  assert.equal(resolve(female, 'classic'), null);
  for (const mode of ['index', 'custom', 'kiln', 'tavern', '__proto__', 'unknown', null]) {
    assert.equal(resolve(card, mode), null);
  }

  const { cardVisual } = await import('../../src/ui/components/card-visual.js');
  const face = Object.freeze({ name: 'Twin Cut', artPath: card, hasArt: true, fallbackIcon: 'attack' });
  assert.ok(cardVisual(face).includes(`<img src="${objectUrl('a')}"`));
  assert.equal(face.artPath, card);
  for (const artPath of [missing, './assets/art/cards/defend.webp', '../' + card, objectUrl('a')]) {
    const html = cardVisual({ ...face, artPath });
    assert.match(html, /data-has-art="false"/);
    assert.match(html, /class="emblem"/);
    assert.doesNotMatch(html, /<img/);
  }

  const { standee, mountTravelerArt } = await import('../../src/ui/battle-standees.js');
  assert.ok(standee({ hasArt: true, artPath: enemy }).includes(`src="${objectUrl('c')}"`));
  assert.doesNotMatch(standee({ hasArt: true, artPath: missing }), /<img/);
  for (const persona of ['female', 'male']) {
    const html = standee({}, 'rogue', persona);
    assert.ok(html.includes(`data-persona="${persona}"`));
    assert.match(html, /<svg/);
    const node = {
      isConnected: true, dataset: { artKey: `traveler-${persona}-rogue`, facing: 'right' },
      ownerDocument: { createElement: () => ({ dataset: {}, async decode() {} }) },
      append(image) { this.image = image; image.parentNode = this; },
    };
    await mountTravelerArt(node);
    if (persona === 'female') assert.equal(node.image.src, objectUrl('b'));
    else assert.equal(node.image, undefined);
  }
  const { arcPanel } = await import('../../src/ui/arc-panels.js');
  const panel = arcPanel({ name: 'start', persona: 'female' }).html;
  assert.ok(panel.includes(`src="${objectUrl('b')}"`));
  assert.match(panel, /arc-standee-fallback/);

  const { PANTHEON_ART, paintPantheonArt } = await import('../../src/ui/pantheon-art.js');
  assert.equal(PANTHEON_ART['tarot-hermes'].src, document.baseURI + objectUrl('d'));
  assert.equal(PANTHEON_ART['tarot-back'].src, document.baseURI + objectUrl('e'));
  assert.equal(PANTHEON_ART['keeper-calm'].src, null);
  const box = { dataset: {}, style: {}, setAttribute() {} };
  paintPantheonArt('keeper-calm', box);
  assert.match(box.innerHTML, /<svg/);
});
