import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardVisual } from '../../src/ui/components/card-visual.js';
import { cardTile } from '../../src/ui/components/primitives.js';
import { cardView } from '../../src/ui/viewmodel.js';
import { resolveCardDefinition } from '../../src/engine/effects.js';
import { CURSE_CARDS, STATUS_CARDS, getHeroClass } from '../../src/worlds/index.js';

// Captured from primitives.cardTile at locked base 9ecb99bd. The no-renderFace
// path must stay byte-for-byte identical while the component is introduced.
const BASELINE_COMPACT = "<button type=\"button\" class=\"card\" data-card-id=\"twin-cut-1\" data-card-lod=\"compact\" data-card-type=\"attack\"\n      data-testid=\"card-twin-cut-1\"\n      aria-label=\"Twin Cut. 1 Energy. Deal 4 damage twice.\"\n      aria-pressed=\"false\" aria-disabled=\"true\">\n    <span class=\"card-face\"><span class=\"card-visual\"><span class=\"card-head\"><span class=\"cost\">1</span></span><span class=\"art \" aria-hidden=\"true\" data-has-art=\"false\">\n    <span class=\"emblem\"><svg class=\"icon\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M20 3l-1 7L9 19l-4-4L14 5zM4 14l6 6m-4-2-3 3\"/></svg></span>\n    </span></span>\n    <span class=\"card-copy\"><span class=\"card-name\">Twin Cut</span>\n    \n    \n    <span class=\"card-micro\">4×2</span>\n    <span class=\"card-rule\">Deal 4 damage twice.</span></span></span></button>";
const BASELINE_UPGRADED = "<button type=\"button\" class=\"card\" data-card-id=\"twin-cut-2\" data-card-lod=\"compact\" data-card-type=\"attack\" data-rarity=\"common\" data-upgraded=\"true\"\n      data-testid=\"card-twin-cut-2\"\n      aria-label=\"Twin Cut+. 1 Energy. Deal 4 damage twice.\"\n      aria-pressed=\"false\" aria-disabled=\"true\">\n    <span class=\"card-face\"><span class=\"card-visual\"><span class=\"card-head\"><span class=\"cost\">1</span></span><span class=\"art \" aria-hidden=\"true\" data-has-art=\"true\">\n    <span class=\"emblem\"><svg class=\"icon\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M20 3l-1 7L9 19l-4-4L14 5zM4 14l6 6m-4-2-3 3\"/></svg></span>\n    <img src=\"./assets/art/cards/twin-cut.webp\" alt=\"\" draggable=\"false\"></span></span>\n    <span class=\"card-copy\"><span class=\"card-name\">Twin Cut<span class=\"upgrade-mark\">+</span></span>\n    \n    \n    <span class=\"card-micro\">4×2</span>\n    <span class=\"card-rule\">Deal 4 damage twice.</span></span></span></button>";
const BASELINE_DRAFT = "<article class=\"card\" data-card-lod=\"draft\" data-card-type=\"attack\">\n    <span class=\"card-face\"><span class=\"card-visual\"><span class=\"card-head\"><span class=\"cost\">1</span></span><span class=\"art \" aria-hidden=\"true\" data-has-art=\"false\">\n    <span class=\"emblem\"><svg class=\"icon\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M20 3l-1 7L9 19l-4-4L14 5zM4 14l6 6m-4-2-3 3\"/></svg></span>\n    </span></span>\n    <span class=\"card-copy\"><span class=\"card-name\">Twin Cut</span>\n    \n    \n    \n    <span class=\"card-rule\">Deal 4 damage twice.</span></span></span></article>";

const syntheticCard = (overrides = {}) => ({
  id: 'twin-cut-1', name: 'Twin Cut', type: 'attack', cost: 1, upgraded: false,
  hasArt: false, artPath: null, fallbackIcon: 'attack', rules: 'Deal 4 damage twice.', micro: '4×2', keywords: [],
  ...overrides,
});

const syntheticFace = (overrides = {}) => ({
  id: 'twin-cut-instance', cardId: 'twin-cut', name: 'Twin Cut', cost: 1, upgraded: false,
  artPath: null, hasArt: false, fallbackIcon: 'attack', micro: '4×2', rules: 'Deal 4 damage twice.', keywords: [],
  ...overrides,
});

function definitionsFor(heroId) {
  const hero = getHeroClass(heroId);
  return [...hero.starterCards, ...hero.classCards];
}

function realFace(heroId, cardId, { upgraded = false, locale = 'en' } = {}) {
  const definitions = definitionsFor(heroId);
  const definition = definitions.find(card => card.id === cardId);
  assert.ok(definition, `missing card ${heroId}/${cardId}`);
  const view = cardView(resolveCardDefinition(definition, upgraded), `${cardId}-instance`, definitions, locale, heroId);
  return {
    id: view.id, cardId: definition.id, name: view.name, cost: view.cost, upgraded: view.upgraded,
    artPath: view.artPath, hasArt: view.hasArt, fallbackIcon: view.fallbackIcon, micro: view.micro,
    rules: view.rules, keywords: view.keywords,
  };
}

function afflictionFace(cardId, locale = 'en') {
  const definition = [...STATUS_CARDS, ...CURSE_CARDS].find(card => card.id === cardId);
  assert.ok(definition, `missing affliction ${cardId}`);
  const view = cardView(resolveCardDefinition(definition, false), cardId, [], locale);
  return {
    id: `${cardId}-instance`, cardId, name: view.name, cost: view.cost, upgraded: view.upgraded,
    artPath: view.artPath, hasArt: view.hasArt, fallbackIcon: view.fallbackIcon, micro: view.micro,
    rules: view.rules, keywords: view.keywords,
  };
}

const nameText = html => {
  const match = html.match(/<span class="card-name">([\s\S]*?)<\/span>(?=<span class="card-(?:micro|rule|hint)">|<\/span>)/);
  return match ? match[1].replace(/<[^>]+>/g, '') : null;
};

const costFace = overrides => syntheticFace({ micro: '', rules: '', keywords: [], ...overrides });

function assertNoInteractive(html) {
  assert.doesNotMatch(html, /<(?:button|a|input|select|textarea|form|details|summary)\b/i);
  assert.doesNotMatch(html, /\stabindex\s*=/i);
  assert.doesNotMatch(html, /\sid\s*=/i);
  assert.doesNotMatch(html, /<[a-z][^>]*\son[a-z]+\s*=/i);
}

test('cardTile without renderFace is byte-for-byte the locked baseline', () => {
  assert.equal(cardTile(syntheticCard(), { locale: 'en' }), BASELINE_COMPACT);
  assert.equal(cardTile(syntheticCard({
    id: 'twin-cut-2', name: 'Twin Cut+', upgraded: true, displayRarity: 'common',
    hasArt: true, artPath: './assets/art/cards/twin-cut.webp',
  }), { locale: 'en' }), BASELINE_UPGRADED);
  assert.equal(cardTile(syntheticCard(), { locale: 'zh', lod: 'draft', staticRow: true, slot: 'shelf-1' }), BASELINE_DRAFT);
});

test('omitting, nulling or non-function renderFace keeps every representative card unchanged', () => {
  const variants = [
    [syntheticCard(), { locale: 'en' }],
    [syntheticCard({ playable: true, price: 3, displayRarity: 'rare', keywords: ['Exhaust'] }), { locale: 'en', slot: 's1' }],
    [syntheticCard({ lod: 'action' }), { locale: 'zh', lod: 'action' }],
    [syntheticCard({ displayRarity: 'special', price: 7 }), { locale: 'en', lod: 'relic' }],
    [syntheticCard({ grantedCards: [{ name: 'Strike', upgraded: false }] }), { locale: 'en', lod: 'draft', staticRow: true }],
    [syntheticCard({ embark: { hp: 4, archetype: 'Escort' } }), { locale: 'en', microOnly: true }],
    [syntheticCard({ cost: null, type: 'status', displayRarity: 'none', playable: false }), { locale: 'zh' }],
    [syntheticCard({ upgraded: true, displayRarity: 'uncommon', hasArt: true, artPath: './assets/art/cards/twin-cut.webp' }), { locale: 'zh' }],
  ];
  for (const [card, options] of variants) {
    const baseline = cardTile(card, options);
    assert.equal(cardTile(card, { ...options, renderFace: undefined }), baseline);
    assert.equal(cardTile(card, { ...options, renderFace: null }), baseline);
    assert.equal(cardTile(card, { ...options, renderFace: 'not-a-function' }), baseline);
    assert.equal(cardTile(card, { ...options, renderFace: () => undefined }), baseline);
    assert.equal(cardTile(card, { ...options, renderFace: () => 42 }), baseline);
  }
});

test('renderFace output replaces only the face inside the host button or article', () => {
  const faceHtml = '<span class="card-face" data-surface="hand" data-testid="custom-face"><span class="card-copy"><span class="card-name">Custom</span></span></span>';
  const calls = [];
  const card = syntheticCard({ id: 'guarded-1', playable: false });
  const html = cardTile(card, {
    locale: 'zh', lod: 'draft', microOnly: true, slot: 'shelf-7',
    renderFace: (received, context) => {
      calls.push([received, context]);
      return faceHtml;
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], card);
  assert.deepEqual(calls[0][1], { locale: 'zh', lod: 'draft', microOnly: true });
  assert.ok(html.includes(faceHtml));
  assert.equal((html.match(/class="card-face"/g) ?? []).length, 1);
  assert.match(html, /^<button type="button" class="card" data-card-id="guarded-1"/);
  assert.match(html, /data-testid="card-guarded-1"/);
  assert.match(html, /data-shelf-slot="shelf-7"/);
  assert.match(html, /data-card-lod="draft"/);
  assert.match(html, /aria-label="Twin Cut/);
  assert.match(html, /aria-pressed="false" aria-disabled="true"/);
  assert.ok(html.endsWith('</button>'));

  const article = cardTile(card, { staticRow: true, renderFace: () => faceHtml });
  assert.match(article, /^<article class="card"/);
  assert.ok(article.endsWith(`</article>`));
  assert.ok(article.includes(faceHtml));
  assert.doesNotMatch(article, /data-card-id=/);
});

test('one printed face renders on all six surfaces with only data-surface changing', () => {
  const face = realFace('warrior', 'twin-cut');
  const hand = cardVisual(face, { surface: 'hand' });
  assert.match(hand, /^<span class="card-face" data-surface="hand">/);
  for (const surface of ['hand', 'draft', 'shop', 'inspector', 'legacy', 'keepsake']) {
    const html = cardVisual(face, { surface });
    assert.equal(html, hand.replace('data-surface="hand"', `data-surface="${surface}"`));
    assert.ok(html.includes(`data-surface="${surface}"`));
  }
  assert.equal(cardVisual(face), hand);
  assert.equal(cardVisual(face, { surface: 'not-a-surface' }), hand);
  assert.match(hand, /<span class="card-visual"><span class="card-head"><span class="cost" data-cost="1">1<\/span>/);
  assert.match(hand, /<span class="art [^"]*" aria-hidden="true" data-has-art="true">/);
  assert.match(hand, /<img src="\.\/assets\/art\/cards\/twin-cut\.webp" alt="" draggable="false">/);
  assert.match(hand, /<span class="card-copy"><span class="card-name">Twin Cut<\/span><span class="card-micro">4×2 DMG<\/span>/);
  assert.ok(hand.indexOf('class="card-head"') < hand.indexOf('class="art'));
  assertNoInteractive(hand);
});

test('real Warrior and Rogue cards keep name, cost, micro copy and art', () => {
  const twin = cardVisual(realFace('warrior', 'twin-cut'), { locale: 'en' });
  assert.equal(nameText(twin), 'Twin Cut');
  assert.match(twin, /data-cost="1">1</);
  assert.ok(twin.includes('4×2 DMG'));
  assert.ok(twin.includes('twin-cut.webp'));

  const twinZh = cardVisual(realFace('warrior', 'twin-cut', { locale: 'zh' }), { locale: 'zh' });
  assert.equal(nameText(twinZh), '双斩');
  assert.ok(twinZh.includes('4×2 伤'));

  const heavy = cardVisual(realFace('warrior', 'heavy-hand'), { locale: 'en' });
  assert.equal(nameText(heavy), 'Heavy Hand');
  assert.match(heavy, /data-cost="2">2</);

  const smoke = cardVisual(realFace('rogue', 'smoke-step', { locale: 'zh' }), { locale: 'zh' });
  assert.equal(nameText(smoke), '烟步');
  assert.ok(smoke.includes('7 甲·1弱'));
  assert.ok(smoke.includes('smoke-step.webp'));

  const neutralize = cardVisual(realFace('rogue', 'neutralize'), { locale: 'en' });
  assert.equal(nameText(neutralize), 'Neutralize');
  assert.match(neutralize, /data-cost="0">0</);
  assert.ok(!/class="cost"[^>]*>[—–-]</.test(neutralize));

  const upgraded = cardVisual(realFace('warrior', 'twin-cut', { upgraded: true }), { locale: 'en' });
  assert.equal(nameText(upgraded), 'Twin Cut+');
  assert.ok(upgraded.includes('6×2 DMG'));
});

test('zero, null and absent costs are rendered distinctly', () => {
  const zero = cardVisual(costFace({ cost: 0 }), { locale: 'en' });
  assert.match(zero, /<span class="cost" data-cost="0">0<\/span>/);
  assert.ok(!zero.includes('×'));
  assert.doesNotMatch(zero, /class="cost"[^>]*>—?</);

  const unplayable = cardVisual(costFace({ cost: null }), { locale: 'en' });
  assert.match(unplayable, /<span class="cost cost-unplayable" data-unplayable role="img" aria-label="Unplayable">×<\/span>/);
  assert.ok(!unplayable.includes('data-cost='));

  const unplayableZh = cardVisual(costFace({ cost: null }), { locale: 'zh' });
  assert.match(unplayableZh, /aria-label="不可打出">×<\/span>/);

  const absent = cardVisual(costFace({ cost: undefined }), { locale: 'en' });
  assert.ok(!absent.includes('class="cost'));
  assert.ok(!absent.includes('data-cost'));
  assert.ok(!absent.includes('×'));
  assert.match(absent, /<span class="card-head"><\/span>/);
});

test('disabled and unplayable cards retain unplayable face semantics inside the host', () => {
  const dazed = afflictionFace('dazed');
  const wrapped = cardTile({ ...dazed, type: 'status', playable: false }, {
    renderFace: card => cardVisual(card, { locale: 'en' }),
  });
  assert.match(wrapped, /^<button type="button" class="card" data-card-id="dazed-instance"/);
  assert.match(wrapped, /aria-disabled="true"/);
  assert.match(wrapped, /cost-unplayable/);
  assert.match(wrapped, /data-unplayable role="img" aria-label="Unplayable">×/);
  assert.match(wrapped, /class="card-name">Dazed/);
});

test('blood and HP payments stay visible and are never called free', () => {
  const blood = cardVisual(costFace({ cost: 0, bloodCost: 3 }), { locale: 'en' });
  assert.match(blood, /data-cost="0">0</);
  assert.match(blood, /<span class="card-hp-cost" data-hp-cost="3" data-hp-cost-kind="bloodCost">-3 HP<\/span>/);
  assert.doesNotMatch(blood, /free|免费/i);

  const selfCost = cardVisual(costFace({ cost: 1, selfHpCost: 2 }), { locale: 'en' });
  assert.match(selfCost, /data-cost="1">1</);
  assert.match(selfCost, /data-hp-cost="2" data-hp-cost-kind="selfHpCost">-2 HP<\/span>/);
  assert.doesNotMatch(selfCost, /free|免费/i);

  const chinese = cardVisual(costFace({ cost: 0, hpCost: 5 }), { locale: 'zh' });
  assert.match(chinese, /data-hp-cost="5" data-hp-cost-kind="hpCost">-5 生命<\/span>/);
  assert.doesNotMatch(chinese, /免费|free/i);
});

test('upgraded names never lose a letter, never double the plus and never become the card ID', () => {
  const withPlus = cardVisual(syntheticFace({ name: 'Twin Cut+', upgraded: true }), { locale: 'en' });
  const withoutPlus = cardVisual(syntheticFace({ name: 'Twin Cut', upgraded: true }), { locale: 'en' });
  assert.equal(withPlus, withoutPlus);
  assert.equal(nameText(withPlus), 'Twin Cut+');
  assert.equal((withPlus.match(/upgrade-mark/g) ?? []).length, 1);
  assert.ok(!withPlus.includes('Twin Cu<'));
  assert.ok(!withPlus.includes('++'));

  const literalPlus = cardVisual(syntheticFace({ name: 'Twin Cut+', upgraded: false }), { locale: 'en' });
  assert.equal(nameText(literalPlus), 'Twin Cut+');
  assert.ok(!literalPlus.includes('upgrade-mark'));

  const localized = cardVisual(syntheticFace({ cardId: 'twin-cut', name: '双斩' }), { locale: 'zh' });
  assert.equal(nameText(localized), '双斩');
  assert.ok(!localized.includes('twin-cut'));

  const long = 'Sundering Arc of the Unbroken Vow';
  const longHtml = cardVisual(syntheticFace({ name: long, micro: '11×3 DMG' }), { locale: 'en' });
  assert.equal(nameText(longHtml), long);
  assert.ok(!longHtml.includes('…'));
  assert.ok(longHtml.includes('11×3 DMG'));
});

test('same-name variants stay distinct and keep their own printed numbers', () => {
  const first = cardVisual(syntheticFace({ id: 'first', cost: 1, micro: '4×2 DMG' }), { locale: 'en' });
  const second = cardVisual(syntheticFace({ id: 'second', cost: 2, micro: '6×2 DMG' }), { locale: 'en' });
  assert.notEqual(first, second);
  assert.equal(nameText(first), 'Twin Cut');
  assert.equal(nameText(second), 'Twin Cut');
  assert.match(first, /data-cost="1">1</);
  assert.match(second, /data-cost="2">2</);
  assert.ok(first.includes('4×2 DMG'));
  assert.ok(second.includes('6×2 DMG'));
});

test('same-origin asset paths render an image request, hostile or unknown paths never do', () => {
  for (const path of ['./assets/art/cards/twin-cut.webp', 'assets/art/cards/twin-cut.webp', '/assets/art/cards/twin-cut.webp']) {
    const html = cardVisual(syntheticFace({ hasArt: true, artPath: path }), { locale: 'en' });
    assert.ok(html.includes(`<img src="${path}" alt="" draggable="false">`), path);
  }

  const rejected = [
    'https://evil.example/art.webp', 'http://evil.example/art.webp', '//evil.example/art.webp',
    'javascript:alert(1)', 'data:image/png;base64,AAAA', 'file:///etc/passwd', 'blob:https://evil.example/x',
    '../secret.webp', '../../assets/art/cards/twin-cut.webp', './assets/../secret.webp',
    './assets/%2e%2e/secret.webp', './assets/a b.webp', './assets/a".webp', './assets/a<b.webp',
    '/other/art.webp', './assets2/art.webp', '', '   ', 'assets\\art\\twin-cut.webp', 'assets/art/x.webp?v=2',
  ];
  for (const path of rejected) {
    const html = cardVisual(syntheticFace({ hasArt: true, artPath: path }), { locale: 'en' });
    assert.ok(!html.includes('<img'), `image emitted for ${JSON.stringify(path)}`);
    if (path.trim()) assert.ok(!html.includes(path), `untrusted path leaked for ${JSON.stringify(path)}`);
    assert.match(html, /data-has-art="false"/);
    assert.match(html, /<span class="card-name">Twin Cut<\/span>/);
    assertNoInteractive(html);
  }

  const noArtFlag = cardVisual(syntheticFace({ hasArt: false, artPath: './assets/art/cards/twin-cut.webp' }), { locale: 'en' });
  assert.ok(!noArtFlag.includes('<img'));
  assert.match(noArtFlag, /data-has-art="false"/);
});

test('missing and unknown art falls back to the printed emblem without collapsing the name', () => {
  const fallback = cardVisual(syntheticFace({ hasArt: false, artPath: null, fallbackIcon: 'block' }), { locale: 'en' });
  assert.match(fallback, /<span class="emblem"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true">/);
  assert.ok(fallback.includes('M12 2l8 4v6c0 4-4 8-8 10-4-2-8-6-8-10V6zM8 12l3 3 5-6'));
  assert.equal(nameText(fallback), 'Twin Cut');

  const unknownIcon = cardVisual(syntheticFace({ fallbackIcon: '"><script>alert(1)</script>' }), { locale: 'en' });
  assert.ok(!unknownIcon.includes('<script'));
  assert.match(unknownIcon, /<span class="emblem"><svg class="icon"/);
  assert.equal(nameText(unknownIcon), 'Twin Cut');
});

test('hostile text in every printed field is escaped', () => {
  const hostile = cardVisual({
    id: 'hostile', cardId: 'hostile', name: '"><img src=x onerror=alert(1)>', cost: 1, upgraded: false,
    hasArt: false, fallbackIcon: 'attack', micro: '<script>alert(2)</script>',
    rules: '<b onmouseover=alert(3)>rules</b>', keywords: ['<i>'],
  }, { hint: '</span><svg onload=alert(4)>', locale: 'en' });
  assert.ok(!hostile.includes('<img'));
  assert.ok(!hostile.includes('<script'));
  assert.ok(!hostile.includes('<svg onload'));
  assert.ok(!hostile.includes('<b '));
  assert.ok(hostile.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(hostile.includes('&lt;script&gt;alert(2)&lt;/script&gt;'));
  assert.ok(hostile.includes('&lt;/span&gt;&lt;svg onload=alert(4)&gt;'));
  assertNoInteractive(hostile);

  const hostileRules = cardVisual({
    id: 'rules', name: 'Safe', cost: 1, hasArt: false, fallbackIcon: 'attack',
    rules: '<b onmouseover=alert(3)>rules</b>',
  }, { locale: 'en' });
  assert.ok(!hostileRules.includes('<b '));
  assert.ok(hostileRules.includes('&lt;b onmouseover=alert(3)&gt;rules&lt;/b&gt;'));

  const hostileUpgrade = cardVisual({
    id: 'up', name: '<img src=x onerror=alert(1)>', cost: 1, upgraded: true, hasArt: false, fallbackIcon: 'attack',
  }, { locale: 'en' });
  assert.ok(!hostileUpgrade.includes('<img'));
  assert.ok(hostileUpgrade.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.equal((hostileUpgrade.match(/upgrade-mark/g) ?? []).length, 1);
});

test('hint is optional plain escaped text after the micro line', () => {
  const withHint = cardVisual(syntheticFace(), { hint: '3 Block left', locale: 'en' });
  assert.ok(withHint.includes('<span class="card-hint">3 Block left</span>'));
  assert.ok(withHint.indexOf('class="card-micro"') < withHint.indexOf('class="card-hint"'));
  for (const hint of ['', null, undefined, '<b>x</b>']) {
    const html = cardVisual(syntheticFace(), { hint, locale: 'en' });
    if (hint === '<b>x</b>') {
      assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'));
      assert.ok(!html.includes('<b>x</b>'));
    } else {
      assert.ok(!html.includes('card-hint'));
    }
  }
});

test('rivet none, ready and spent have distinct markup and accessible labels', () => {
  const none = cardVisual(syntheticFace(), { rivet: 'none', locale: 'en' });
  assert.ok(!none.includes('data-rivet'));
  assert.ok(!none.includes('card-rivet'));

  const ready = cardVisual(syntheticFace(), { rivet: 'ready', locale: 'en' });
  assert.match(ready, /^<span class="card-face" data-surface="hand" data-rivet="ready">/);
  assert.match(ready, /<span class="card-rivet card-rivet-ready" data-rivet-state="ready">/);
  assert.match(ready, /<span class="rivet-dot" data-rivet-shape="solid" aria-hidden="true"><\/span>/);
  assert.ok(ready.includes('<span class="rivet-label">Rivet ready</span>'));

  const spent = cardVisual(syntheticFace(), { rivet: 'spent', locale: 'en' });
  assert.match(spent, /^<span class="card-face" data-surface="hand" data-rivet="spent">/);
  assert.match(spent, /<span class="card-rivet card-rivet-spent" data-rivet-state="spent">/);
  assert.match(spent, /<span class="rivet-dot" data-rivet-shape="dent" aria-hidden="true"><\/span>/);
  assert.ok(spent.includes('<span class="rivet-label">Rivet spent</span>'));

  assert.notEqual(ready, spent);
  const readyZh = cardVisual(syntheticFace(), { rivet: 'ready', locale: 'zh' });
  assert.ok(readyZh.includes('铆钉可用'));
  const invalid = cardVisual(syntheticFace(), { rivet: 'READY', locale: 'en' });
  assert.equal(invalid, none);
  assertNoInteractive(ready);
  assertNoInteractive(spent);
});

test('faces contain no interactive descendants, tabindex or id attributes', () => {
  const faces = [
    syntheticFace(),
    syntheticFace({ cost: null }),
    syntheticFace({ cost: 0, bloodCost: 3 }),
    syntheticFace({ name: 'Twin Cut+', upgraded: true }),
    syntheticFace({ hasArt: true, artPath: './assets/art/cards/twin-cut.webp' }),
    realFace('rogue', 'smoke-step'),
    afflictionFace('iron-shackle'),
  ];
  for (const surface of ['hand', 'draft', 'shop', 'inspector', 'legacy', 'keepsake']) {
    for (const rivet of ['none', 'ready', 'spent']) {
      for (const face of faces) {
        const html = cardVisual(face, { locale: 'en', surface, rivet, hint: 'hint' });
        assertNoInteractive(html);
      }
    }
  }
});

test('primitives.js keeps a one-way dependency and never imports card-visual', () => {
  const primitives = readFileSync(new URL('../../src/ui/components/primitives.js', import.meta.url), 'utf8');
  assert.doesNotMatch(primitives, /from\s+['"][^'"]*card-visual/);
  const component = readFileSync(new URL('../../src/ui/components/card-visual.js', import.meta.url), 'utf8');
  assert.match(component, /from '\.\/primitives\.js'/);
});
